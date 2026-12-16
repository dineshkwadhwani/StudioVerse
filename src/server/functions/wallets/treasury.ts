import "server-only";
import { adminDb } from "@/server/db";
import { getActiveTenantMembership } from "@/server/tenant-membership";
import {
  doc,
  serverTimestamp,
  TREASURY_OWNER_USER_ID,
  type DocumentData,
  type DocumentReference,
  type Transaction,
} from "@/lib/db/firestore";

export { TREASURY_OWNER_USER_ID };

const DEFAULT_TREASURY_OPENING_COINS = 100000;

export const WALLET_TX_SOURCE = {
  REGISTRATION: "registration",
  PROFILE_COMPLETION: "profile-completion",
  REFERRAL: "referral",
  ASSIGNMENT: "assignment",
  PROMOTION: "promotion",
  MANUAL_OFFLINE_ALLOCATION: "manual_offline_allocation",
  CASHOUT: "cashout",
} as const;

export type WalletUserType = "company" | "professional" | "individual" | "superadmin";

export const buildWalletId = (userId: string, tenantId: string): string => `${tenantId.trim()}::${userId.trim()}`;
export const buildTenantTreasuryWalletId = (tenantId: string): string => `treasury::${tenantId.trim()}`;

export function getTenantOpeningCoins(tenantData: DocumentData | undefined): number {
  const value = Number(tenantData?.walletConfig?.superAdminOpeningCoins ?? DEFAULT_TREASURY_OPENING_COINS);
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : DEFAULT_TREASURY_OPENING_COINS;
}

export const getTopupChunk = (openingCoins: number): number =>
  Math.max(1, Math.floor(openingCoins || DEFAULT_TREASURY_OPENING_COINS));

const displayName = (data: DocumentData | undefined, fallback: string): string =>
  String(data?.fullName ?? data?.name ?? fallback).trim() || fallback;

export type EarningsRecipient = {
  walletUserId: string;
  walletUserType: WalletUserType;
  walletUserName: string;
};

/** Professionals' earnings are credited to their associated company wallet. */
export async function resolveEarningsRecipientForUser(args: {
  tenantId: string;
  userId: string;
  fallbackName?: string;
}): Promise<EarningsRecipient> {
  const userId = args.userId.trim();
  if (!userId) throw new Error("userId is required to resolve earnings recipient.");

  const [source, membership] = await Promise.all([
    adminDb.getDoc(doc({}, "users", userId)),
    getActiveTenantMembership(userId, args.tenantId),
  ]);
  if (!source.exists() || !membership) throw new Error("User does not have an active membership in this studio.");
  const data = source.data();
  const userType = membership.userType;
  const name = displayName(data, args.fallbackName ?? "User");
  const companyId = membership.associatedCompanyId?.trim();

  if (userType === "professional" && companyId) {
    const [company, companyMembership] = await Promise.all([
      adminDb.getDoc(doc({}, "users", companyId)),
      getActiveTenantMembership(companyId, args.tenantId),
    ]);
    const companyData = company.data();
    if (!company.exists() || companyMembership?.userType !== "company") {
      throw new Error("Associated company does not have an active membership in this studio.");
    }
    return { walletUserId: companyId, walletUserType: "company", walletUserName: displayName(companyData, name) };
  }
  return { walletUserId: userId, walletUserType: userType, walletUserName: name };
}

export type ResolvedWallet = { id: string; ref: DocumentReference; data: DocumentData; exists: boolean };

/** Finds a user's wallet by scoped id, falling back to a legacy wallet id equal to the bare user id. */
export async function resolveWalletInTransaction(tx: Transaction, userId: string, tenantId: string): Promise<ResolvedWallet> {
  const scopedId = buildWalletId(userId, tenantId);
  const scopedRef = doc({}, "wallets", scopedId);
  const scopedSnap = await tx.get(scopedRef);
  if (scopedSnap.exists()) {
    const data = scopedSnap.data() ?? {};
    if (String(data.tenantId ?? "") !== tenantId || String(data.userId ?? "") !== userId) {
      throw new Error("Wallet does not match the requested user and studio.");
    }
    return { id: scopedId, ref: scopedRef, data, exists: true };
  }

  const legacyRef = doc({}, "wallets", userId);
  const legacySnap = await tx.get(legacyRef);
  if (legacySnap.exists() && String(legacySnap.data()?.tenantId ?? "") === tenantId) {
    const data = legacySnap.data() ?? {};
    if (data.userId && String(data.userId) !== userId) {
      return { id: scopedId, ref: scopedRef, data: {}, exists: false };
    }
    return { id: userId, ref: legacyRef, data, exists: true };
  }
  return { id: scopedId, ref: scopedRef, data: {}, exists: false };
}

export type TreasuryGrant = {
  tenantId: string;
  openingCoins: number;
  actorId: string;
  wallet: ResolvedWallet;
  recipient: EarningsRecipient;
  coins: number;
  source: string;
  topupReason: string;
  userReason: string;
  treasuryReason: string;
  extra?: DocumentData;
  treasuryExtra?: DocumentData;
};

/** Credits the recipient wallet and debits the tenant treasury (auto-topping it up when short), within one transaction. */
export async function grantFromTreasury(tx: Transaction, grant: TreasuryGrant): Promise<void> {
  const { tenantId, recipient, wallet, coins, actorId } = grant;
  if (!tenantId.trim() || !recipient.walletUserId.trim() || !Number.isFinite(coins) || coins <= 0) {
    throw new Error("A valid studio, recipient, and positive coin amount are required.");
  }
  if (
    (wallet.exists &&
      (String(wallet.data.tenantId ?? "") !== tenantId ||
        (wallet.data.userId && String(wallet.data.userId) !== recipient.walletUserId) ||
        (!wallet.data.userId && wallet.id !== recipient.walletUserId))) ||
    (wallet.id !== buildWalletId(recipient.walletUserId, tenantId) && wallet.id !== recipient.walletUserId)
  ) {
    throw new Error("Wallet does not match the requested recipient and studio.");
  }
  const treasuryId = buildTenantTreasuryWalletId(tenantId);
  const treasuryRef = doc({}, "wallets", treasuryId);
  const treasurySnap = await tx.get(treasuryRef);
  const treasury = treasurySnap.data() ?? {};
  if (treasurySnap.exists() && String(treasury.tenantId ?? "") !== tenantId) {
    throw new Error("Treasury wallet does not match the requested studio.");
  }

  let available = Number(treasury.availableCoins ?? (treasurySnap.exists() ? 0 : grant.openingCoins));
  let issued = Number(treasury.totalIssuedCoins ?? (treasurySnap.exists() ? 0 : grant.openingCoins));
  const utilized = Number(treasury.utilizedCoins ?? 0);
  const chunk = getTopupChunk(grant.openingCoins);
  let topup = 0;
  while (!Number.isFinite(available) || available < coins) {
    available = Number.isFinite(available) ? available : 0;
    available += chunk;
    issued += chunk;
    topup += chunk;
  }

  tx.set(
    wallet.ref,
    {
      userId: recipient.walletUserId,
      tenantId,
      userType: recipient.walletUserType,
      userName: recipient.walletUserName,
      totalIssuedCoins: Number(wallet.data.totalIssuedCoins ?? 0) + coins,
      utilizedCoins: Number(wallet.data.utilizedCoins ?? 0),
      availableCoins: Number(wallet.data.availableCoins ?? 0) + coins,
      createdBy: wallet.data.createdBy ?? recipient.walletUserId,
      updatedBy: actorId,
      createdAt: wallet.data.createdAt ?? serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  tx.set(
    treasuryRef,
    {
      userId: TREASURY_OWNER_USER_ID,
      tenantId,
      userType: "superadmin",
      userName: "Tenant Treasury",
      totalIssuedCoins: issued,
      availableCoins: available - coins,
      utilizedCoins: utilized + coins,
      createdBy: treasury.createdBy ?? actorId,
      updatedBy: actorId,
      createdAt: treasury.createdAt ?? serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  const newTx = () => doc({}, "walletTransactions", crypto.randomUUID());
  const treasuryBase = {
    walletId: treasuryId,
    userId: TREASURY_OWNER_USER_ID,
    tenantId,
    userType: "superadmin",
    userName: "Tenant Treasury",
    createdBy: actorId,
    createdAt: serverTimestamp(),
  };

  if (topup > 0) {
    tx.set(newTx(), {
      ...treasuryBase,
      transactionType: "credit",
      coins: topup,
      reason: grant.topupReason,
      source: WALLET_TX_SOURCE.MANUAL_OFFLINE_ALLOCATION,
    });
  }

  tx.set(newTx(), {
    walletId: wallet.id,
    userId: recipient.walletUserId,
    tenantId,
    userType: recipient.walletUserType,
    userName: recipient.walletUserName,
    transactionType: "credit",
    coins,
    reason: grant.userReason,
    source: grant.source,
    createdBy: actorId,
    createdAt: serverTimestamp(),
    ...grant.extra,
  });

  tx.set(newTx(), {
    ...treasuryBase,
    transactionType: "debit",
    coins,
    reason: grant.treasuryReason,
    source: grant.source,
    ...grant.treasuryExtra,
  });
}
