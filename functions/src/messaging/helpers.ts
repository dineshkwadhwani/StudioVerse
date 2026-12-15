import {FieldValue} from "firebase-admin/firestore";
import {HttpsError} from "firebase-functions/v2/https";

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

export type ResolvedWallet = {
  id: string;
  ref: FirebaseFirestore.DocumentReference;
  data: {
    userId?: string;
    tenantId?: string;
    userType?: string;
    userName?: string;
    availableCoins?: number;
    utilizedCoins?: number;
    totalIssuedCoins?: number;
  };
};

function num(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : fallback;
}

export function buildScopedWalletId(userId: string, tenantId: string): string {
  return `${tenantId.trim()}${WALLET_ID_SEPARATOR}${userId.trim()}`;
}

export async function resolveWalletInTransaction(args: {
  tx: FirebaseFirestore.Transaction;
  db: FirebaseFirestore.Firestore;
  userId: string;
  tenantId: string;
}): Promise<ResolvedWallet | null> {
  const scopedId = buildScopedWalletId(args.userId, args.tenantId);
  const scopedRef = args.db.collection("wallets").doc(scopedId);
  const legacyRef = args.db.collection("wallets").doc(args.userId);

  const [scopedSnap, legacySnap] = await Promise.all([
    args.tx.get(scopedRef),
    args.tx.get(legacyRef),
  ]);

  if (scopedSnap.exists) {
    return {id: scopedSnap.id, ref: scopedRef, data: scopedSnap.data() as ResolvedWallet["data"]};
  }
  if (legacySnap.exists) {
    const legacyData = legacySnap.data() as ResolvedWallet["data"];
    if (String(legacyData.tenantId ?? "") === args.tenantId) {
      return {id: legacySnap.id, ref: legacyRef, data: legacyData};
    }
  }
  return null;
}

export function readLeadConfig(tenantData: unknown): TenantLeadConfig {
  const cfg = (tenantData as {leadConfig?: Partial<TenantLeadConfig>} | undefined)?.leadConfig ?? {};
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
export function isUserAssociated(userData: Record<string, unknown> | undefined): boolean {
  if (!userData) return false;
  const ap = String(userData.associatedProfessionalId ?? "").trim();
  const ac = String(userData.associatedCompanyId ?? "").trim();
  return Boolean(ap) || Boolean(ac);
}

export function buildLeadUnlockId(args: {
  tenantId: string;
  unlockerUserId: string;
  leadUserId: string;
}): string {
  return `${args.tenantId}::${args.unlockerUserId}::${args.leadUserId}`;
}

export async function debitUnlockerAndCreditTreasury(args: {
  tx: FirebaseFirestore.Transaction;
  db: FirebaseFirestore.Firestore;
  tenantId: string;
  unlockerUserId: string;
  feeCoins: number;
  reason: string;
  source: string;
  beneficiaryUserId: string;
}): Promise<{walletId: string; walletTransactionId: string}> {
  const wallet = await resolveWalletInTransaction({
    tx: args.tx,
    db: args.db,
    userId: args.unlockerUserId,
    tenantId: args.tenantId,
  });
  if (!wallet) {
    throw new HttpsError("failed-precondition", "Wallet not found for the unlocker.");
  }
  const available = num(wallet.data.availableCoins);
  if (available < args.feeCoins) {
    throw new HttpsError(
      "failed-precondition",
      `Insufficient credits. Need ${args.feeCoins} but have ${available}.`,
    );
  }

  args.tx.update(wallet.ref, {
    availableCoins: FieldValue.increment(-args.feeCoins),
    utilizedCoins: FieldValue.increment(args.feeCoins),
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: args.unlockerUserId,
  });

  const txRef = args.db.collection("walletTransactions").doc();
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
    createdAt: FieldValue.serverTimestamp(),
  });

  return {walletId: wallet.id, walletTransactionId: txRef.id};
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

export async function resolveActor(args: {
  db: FirebaseFirestore.Firestore;
  uid: string;
}): Promise<ResolvedActor> {
  const snap = await args.db.collection("users").doc(args.uid).get();
  if (!snap.exists) throw new HttpsError("not-found", "Actor profile not found.");
  const data = snap.data() as Record<string, unknown>;
  const userType = String(data.userType ?? "").trim();
  if (userType !== "company" && userType !== "professional" && userType !== "individual") {
    throw new HttpsError("permission-denied", "Actor user type is not allowed.");
  }
  return {
    uid: args.uid,
    userType: userType as ActorUserType,
    tenantId: String(data.tenantId ?? "").trim(),
    associatedCompanyId: String(data.associatedCompanyId ?? "").trim() || undefined,
    associatedProfessionalId: String(data.associatedProfessionalId ?? "").trim() || undefined,
    fullName: String(data.fullName ?? data.name ?? "User").trim(),
    email: String(data.email ?? "").trim(),
  };
}

export const MESSAGING_TX_SOURCE = {
  LEAD_UNLOCK: "lead-unlock",
  MESSAGE_UNLOCK: "message-unlock",
} as const;
