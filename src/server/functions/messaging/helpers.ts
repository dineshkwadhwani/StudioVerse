import "server-only";
import { adminDb } from "@/server/db";
import { doc, increment, serverTimestamp, collection } from "@/lib/db/firestore";
import type { Transaction } from "@/lib/db/firestore";
import { FnError } from "@/server/functions/types";
import { getActiveTenantMembership } from "@/server/tenant-membership";

const WALLET_ID_SEPARATOR = "::";

export type LeadKind = "coach" | "company" | "individual";
export type ActorUserType = "company" | "professional" | "individual";

export type TenantLeadConfig = {
  enableCompanyLead: boolean;
  enableCoachLead: boolean;
  enableIndividualLead: boolean;
  companyLeadFee: number;
  coachLeadFee: number;
  individualLeadFee: number;
};

type WalletData = {
  userId?: string;
  tenantId?: string;
  userType?: string;
  userName?: string;
  availableCoins?: number;
  utilizedCoins?: number;
  totalIssuedCoins?: number;
};

export type ResolvedWallet = {
  id: string;
  ref: ReturnType<typeof doc>;
  data: WalletData;
};

function num(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : fallback;
}

export function buildScopedWalletId(userId: string, tenantId: string): string {
  return `${tenantId.trim()}${WALLET_ID_SEPARATOR}${userId.trim()}`;
}

export async function resolveWalletInTransaction(args: {
  tx: Transaction;
  userId: string;
  tenantId: string;
}): Promise<ResolvedWallet | null> {
  const scopedRef = doc({}, "wallets", buildScopedWalletId(args.userId, args.tenantId));
  const legacyRef = doc({}, "wallets", args.userId);

  const [scopedSnap, legacySnap] = await Promise.all([args.tx.get(scopedRef), args.tx.get(legacyRef)]);

  if (scopedSnap.exists()) {
    const data = scopedSnap.data() as WalletData;
    if (data.userId !== args.userId || data.tenantId !== args.tenantId) {
      throw new FnError("failed-precondition", "Wallet does not match the requested studio and user.");
    }
    return { id: scopedSnap.id, ref: scopedRef, data };
  }
  if (legacySnap.exists()) {
    const legacyData = legacySnap.data() as WalletData;
    if (String(legacyData.tenantId ?? "") === args.tenantId) {
      return { id: legacySnap.id, ref: legacyRef, data: legacyData };
    }
  }
  return null;
}

export function readLeadConfig(tenantData: unknown): TenantLeadConfig {
  const cfg = (tenantData as { leadConfig?: Partial<TenantLeadConfig> } | undefined)?.leadConfig ?? {};
  return {
    enableCompanyLead: Boolean(cfg.enableCompanyLead),
    enableCoachLead: Boolean(cfg.enableCoachLead),
    enableIndividualLead: Boolean(cfg.enableIndividualLead),
    companyLeadFee: num(cfg.companyLeadFee),
    coachLeadFee: num(cfg.coachLeadFee),
    individualLeadFee: num(cfg.individualLeadFee),
  };
}

export function resolveLeadKindForUserType(userType: string): LeadKind {
  if (userType === "professional") return "coach";
  if (userType === "company") return "company";
  return "individual";
}

export function resolveLeadFee(cfg: TenantLeadConfig, leadKind: LeadKind): number {
  if (leadKind === "individual") return cfg.enableIndividualLead ? cfg.individualLeadFee : 0;
  if (leadKind === "coach") return cfg.enableCoachLead ? cfg.coachLeadFee : 0;
  return cfg.enableCompanyLead ? cfg.companyLeadFee : 0;
}

// Association rule: when a Coach/Company is searching, users with non-null
// associatedProfessionalId or associatedCompanyId are off-limits (already
// owned by another coach/company). Individuals searching are unaffected.
export function isUserAssociated(userData: { associatedProfessionalId?: string | null; associatedCompanyId?: string | null } | undefined): boolean {
  if (!userData) return false;
  const ap = String(userData.associatedProfessionalId ?? "").trim();
  const ac = String(userData.associatedCompanyId ?? "").trim();
  return Boolean(ap) || Boolean(ac);
}

export function buildLeadUnlockId(args: { tenantId: string; unlockerUserId: string; leadUserId: string }): string {
  return `${args.tenantId}::${args.unlockerUserId}::${args.leadUserId}`;
}

// Mirrors the original function: debits the unlocker wallet and records the transaction (no treasury credit existed).
export async function debitUnlockerAndCreditTreasury(args: {
  tx: Transaction;
  tenantId: string;
  unlockerUserId: string;
  feeCoins: number;
  reason: string;
  source: string;
  beneficiaryUserId: string;
}): Promise<{ walletId: string; walletTransactionId: string }> {
  const wallet = await resolveWalletInTransaction({
    tx: args.tx,
    userId: args.unlockerUserId,
    tenantId: args.tenantId,
  });
  if (!wallet) {
    throw new FnError("failed-precondition", "Wallet not found for the unlocker.");
  }
  const available = num(wallet.data.availableCoins);
  if (available < args.feeCoins) {
    throw new FnError("failed-precondition", `Insufficient credits. Need ${args.feeCoins} but have ${available}.`);
  }

  args.tx.update(wallet.ref, {
    availableCoins: increment(-args.feeCoins),
    utilizedCoins: increment(args.feeCoins),
    updatedAt: serverTimestamp(),
    updatedBy: args.unlockerUserId,
  });

  const txRef = doc(collection({}, "walletTransactions"));
  args.tx.set(txRef, {
    walletId: wallet.id,
    userId: args.unlockerUserId,
    tenantId: args.tenantId,
    userType: String(wallet.data.userType ?? ""),
    userName: String(wallet.data.userName ?? ""),
    transactionType: "debit",
    coins: args.feeCoins,
    reason: args.reason,
    source: args.source,
    beneficiaryUserId: args.beneficiaryUserId,
    createdBy: args.unlockerUserId,
    createdAt: serverTimestamp(),
  });

  return { walletId: wallet.id, walletTransactionId: txRef.id };
}

export type ResolvedActor = {
  uid: string;
  userType: ActorUserType;
  tenantId: string;
  associatedCompanyId?: string;
  associatedProfessionalId?: string;
  fullName: string;
  email: string;
};

export async function resolveActor(uid: string, tenantId: string): Promise<ResolvedActor> {
  const [snap, membership] = await Promise.all([
    adminDb.getDoc(doc({}, "users", uid)),
    getActiveTenantMembership(uid, tenantId),
  ]);
  if (!snap.exists()) throw new FnError("not-found", "Actor profile not found.");
  if (!membership) throw new FnError("permission-denied", "An active studio membership is required.");
  const data = snap.data() as Record<string, unknown>;
  return {
    uid,
    userType: membership.userType,
    tenantId,
    associatedCompanyId: membership.associatedCompanyId ?? undefined,
    associatedProfessionalId: membership.associatedProfessionalId ?? undefined,
    fullName: String(data.fullName ?? data.name ?? "User").trim(),
    email: String(data.email ?? "").trim(),
  };
}

export const MESSAGING_TX_SOURCE = {
  LEAD_UNLOCK: "lead-unlock",
  MESSAGE_UNLOCK: "message-unlock",
} as const;
