import { collection, doc, getDoc, getDocs, limit, query, where } from "@/lib/db/firestore";
import { httpsCallable } from "@/lib/db/functions";
import { auth } from "@/lib/auth/client";
import { db, functions } from "@/services/firebase";
import { sendAdminAlertToMasterSuperadmin, sendNotificationEmail, sendNotificationToUser } from "@/services/notification.service";
import { isRedeemableSource, PROFILE_COMPLETION_REWARD_COINS, type WalletTransactionSource } from "@/constants/wallet";
import type { NotificationCategory } from "@/constants/notifications";
import type { AssignCoinsInput, WalletRecord, WalletSummary, WalletTransactionRecord, WalletUserType } from "@/types/wallet";
import type { CoinRequest } from "@/types/coinRequest";
import type { CashoutConfig, CashoutRequest } from "@/types/cashoutRequest";

type AdminSelectableUser = {
  id: string;
  name: string;
  userType: WalletUserType;
  status: "active" | "inactive";
  tenantId?: string;
};
type Membership = {
  userType: WalletUserType;
  associatedCompanyId: string | null;
  associatedProfessionalId: string | null;
  companyName: string | null;
};

const TREASURY_WALLET_PREFIX = "treasury::";
export const DEFAULT_MIN_CASHOUT_CREDITS = 40;
export const buildWalletId = (userId: string, tenantId: string): string => `${tenantId.trim()}::${userId.trim()}`;
export const buildTenantTreasuryWalletId = (tenantId: string): string => `treasury::${tenantId.trim()}`;
const text = (value: unknown): string => String(value ?? "").trim();
const number = (value: unknown, fallback = 0): number =>
  Number.isFinite(Number(value)) ? Number(value) : fallback;
const millis = (value: WalletRecord["createdAt"]): number => value?.toMillis?.() ?? 0;
const contextUserIds = (ids: string[], tenantId: string): string[] => [...new Set(ids.map(text)
  .map((id) => id.startsWith(`${tenantId}::`) ? id.slice(tenantId.length + 2) : id.includes("::") ? "" : id)
  .filter(Boolean))];

async function call<T>(name: string, data: object): Promise<T> {
  const result = await httpsCallable<object, T>(functions, name)(data);
  if (!result || result.data === undefined || result.data === null) {
    throw new Error("Wallet operation did not return a result.");
  }
  return result.data;
}

async function actor() {
  const uid = auth.currentUser?.uid?.trim();
  if (!uid) throw new Error("You must be signed in to use wallet credits.");
  const snapshot = await getDoc(doc(db, "users", uid));
  if (!snapshot.exists()) throw new Error("Your user profile could not be resolved.");
  const profile = snapshot.data() as Record<string, unknown>;
  if (profile.userType === "superadmin" && profile.status !== "active") {
    throw new Error("An active superadmin profile is required for wallet operations.");
  }
  return { uid, profile };
}

async function membership(userId: string, tenantId: string): Promise<Membership | null> {
  if (!userId.trim() || !tenantId.trim()) return null;
  const snapshot = await getDocs(query(collection(db, "tenantMemberships"),
    where("userId", "==", userId.trim()), where("tenantId", "==", tenantId.trim()), limit(2)));
  if (snapshot.docs.length > 1) throw new Error("Multiple memberships found for this user and studio.");
  const row = snapshot.docs[0]?.data();
  if (!row || row.status !== "active") return null;
  if (!["company", "professional", "individual"].includes(text(row.userType))) {
    throw new Error("Studio membership has an invalid role.");
  }
  return {
    userType: row.userType as WalletUserType,
    associatedCompanyId: text(row.associatedCompanyId) || null,
    associatedProfessionalId: text(row.associatedProfessionalId) || null,
    companyName: text(row.companyName) || null,
  };
}

async function requireTenant(tenantId: string) {
  if (!tenantId.trim()) throw new Error("A studio is required to resolve a wallet.");
  const current = await actor();
  if (current.profile.userType !== "superadmin" && !await membership(current.uid, tenantId)) {
    throw new Error("You do not have an active membership in this studio.");
  }
  return current;
}

async function authorizeWallet(userId: string, tenantId: string): Promise<void> {
  const current = await requireTenant(tenantId);
  const target = await membership(userId, tenantId);
  if (!target) throw new Error("Wallet owner does not have an active membership in this studio.");
  if (current.profile.userType === "superadmin" || current.uid === userId) return;
  const own = await membership(current.uid, tenantId);
  if (own?.userType === "company" && target.associatedCompanyId === current.uid) return;
  if (own?.userType === "professional" && target.userType === "company" && own.associatedCompanyId === userId) return;
  if (target.userType === "individual" && target.associatedProfessionalId) {
    const professional = await membership(target.associatedProfessionalId, tenantId);
    if (professional?.userType === "professional" &&
      ((own?.userType === "professional" && target.associatedProfessionalId === current.uid) ||
       (own?.userType === "company" && professional.associatedCompanyId === current.uid))) return;
  }
  throw new Error("Wallet owner is not associated with your active studio membership.");
}

function mapWalletDoc(id: string, data: Record<string, unknown>): WalletRecord {
  return {
    id, userId: text(data.userId ?? id), tenantId: text(data.tenantId),
    userType: (data.userType as WalletUserType) ?? "individual", userName: text(data.userName) || "User",
    totalIssuedCoins: number(data.totalIssuedCoins), utilizedCoins: number(data.utilizedCoins),
    availableCoins: number(data.availableCoins), createdBy: text(data.createdBy), updatedBy: text(data.updatedBy),
    createdAt: data.createdAt as WalletRecord["createdAt"], updatedAt: data.updatedAt as WalletRecord["updatedAt"],
  };
}

function mapTransaction(id: string, data: Record<string, unknown>): WalletTransactionRecord {
  return {
    id, walletId: text(data.walletId), userId: text(data.userId), tenantId: text(data.tenantId),
    userType: (data.userType as WalletUserType) ?? "individual", userName: text(data.userName) || "User",
    transactionType: (data.transactionType as WalletTransactionRecord["transactionType"]) ?? "credit",
    coins: number(data.coins), reason: typeof data.reason === "string" ? data.reason : undefined,
    source: data.source as WalletTransactionRecord["source"],
    assignmentId: typeof data.assignmentId === "string" ? data.assignmentId : undefined,
    activityType: typeof data.activityType === "string" ? data.activityType : undefined,
    activityId: typeof data.activityId === "string" ? data.activityId : undefined,
    createdBy: text(data.createdBy), createdAt: data.createdAt as WalletTransactionRecord["createdAt"],
  };
}

export async function getWalletByUserId(userId: string, tenantId: string): Promise<WalletRecord | null> {
  return getWalletByUserAndTenant({ userId, tenantId });
}

export async function getWalletByUserAndTenant(args: { userId: string; tenantId: string }): Promise<WalletRecord | null> {
  const userId = args.userId.trim(), tenantId = args.tenantId.trim();
  if (!userId || !tenantId) throw new Error("A user and studio are required to resolve a wallet.");
  await authorizeWallet(userId, tenantId);
  const scoped = await getDoc(doc(db, "wallets", buildWalletId(userId, tenantId)));
  if (scoped.exists()) {
    const wallet = mapWalletDoc(scoped.id, scoped.data() as Record<string, unknown>);
    if (wallet.userId !== userId || wallet.tenantId !== tenantId) {
      throw new Error("Wallet does not match the requested user and studio.");
    }
    return wallet;
  }
  const snapshot = await getDocs(query(collection(db, "wallets"),
    where("userId", "==", userId), where("tenantId", "==", tenantId)));
  const wallets = snapshot.docs.map((row) => mapWalletDoc(row.id, row.data()));
  return wallets.find((wallet) => wallet.userId === userId && wallet.tenantId === tenantId) ?? null;
}

export async function getWalletForUserContext(userIds: string[], tenantId: string): Promise<WalletRecord | null> {
  await requireTenant(tenantId);
  const current = await actor();
  const ids = contextUserIds(userIds, tenantId);
  if (ids.includes(current.uid)) {
    return getWalletByUserAndTenant({ userId: current.uid, tenantId });
  }
  for (const userId of ids) {
    const wallet = await getWalletByUserAndTenant({ userId, tenantId });
    if (wallet) return wallet;
  }
  return null;
}

export async function debitWalletCredits(args: {
  tenantId: string; userId: string; lookupUserIds?: string[]; credits: number; reason: string;
  source: WalletTransactionSource; createdBy: string; activityType?: string; activityId?: string;
}): Promise<void> {
  if (args.credits === 0) return;
  await call("debitMemberCredits", { ...args, requestId: crypto.randomUUID() });
}

async function rewardMail(args: { userId: string; tenantId: string }, notificationType: NotificationCategory, bonus: number) {
  try {
    const snapshot = await getDoc(doc(db, "users", args.userId));
    const user = snapshot.data();
    if (!user || !text(user.email)) return;
    await sendNotificationEmail({
      tenantId: args.tenantId, notificationType, recipientEmail: text(user.email).toLowerCase(),
      recipientName: text(user.fullName) || "User",
      templateVariables: { recipientName: text(user.fullName) || "User", bonusCoins: String(bonus) },
      metadata: { userId: args.userId, bonusAmount: bonus },
    });
  } catch { /* Notification delivery must not change a committed wallet result. */ }
}

export async function issueRegistrationBonusForUser(args: { userId: string; tenantId: string }): Promise<void> {
  const result = await call<{ status: string }>("issueRegistrationBonus", args);
  if (result.status === "credited") {
    await rewardMail(args, "registrationBonusIssued", await getTenantRegistrationFreeCoins(args.tenantId));
  }
}

export async function issueProfileCompletionRewardForUser(args: { userId: string; tenantId: string }): Promise<"credited" | "already-credited" | "skipped"> {
  const result = await call<{ status: "credited" | "already-credited" | "skipped"; rewardCoins?: number }>("issueProfileCompletionReward", args);
  if (result.status === "credited") {
    await rewardMail(args, "profileCompletionRewardIssued", result.rewardCoins ?? PROFILE_COMPLETION_REWARD_COINS);
  }
  return result.status;
}

export async function ensureWalletExists(args: {
  userId: string; lookupUserIds?: string[]; tenantId: string; userType: WalletUserType; userName: string;
}): Promise<void> {
  await call("initializeMemberWallet", { userId: args.userId, tenantId: args.tenantId });
  try {
    await issueProfileCompletionRewardForUser({ userId: args.userId, tenantId: args.tenantId });
  } catch { /* Wallet initialization must remain available if reward evaluation fails. */ }
}

export async function createWalletForUser(input: {
  userId: string; tenantId: string; userType: WalletUserType; userName: string; createdBy: string;
  initialCoins?: number; reason?: string; source?: "registration" | "referral" | "assignment" | "promotion" | "manual_offline_allocation";
}): Promise<void> {
  if (input.initialCoins !== undefined && input.initialCoins !== 0) {
    throw new Error("Initial credits must be issued through a trusted wallet grant flow.");
  }
  await call("initializeMemberWallet", { userId: input.userId, tenantId: input.tenantId });
}

export async function assignCoins(input: AssignCoinsInput): Promise<void> {
  await call("allocateMemberCoins", { tenantId: input.tenantId, userId: input.userId, coinsToAssign: input.coinsToAssign, operationId: crypto.randomUUID() });
}

export async function ensureTenantTreasuryWallet(input: { tenantId: string; createdBy: string; openingCoins: number }): Promise<void> {
  await backfillTenantTreasuryWallets(input.tenantId);
}

export async function backfillTenantTreasuryWallets(tenantId?: string): Promise<{ status: string; created: number; skipped: number }> {
  const result = await call<{ status: string; created?: number; skipped?: number }>("backfillTenantTreasuryWallets", tenantId ? { tenantId } : {});
  return { status: result.status, created: result.created ?? 0, skipped: result.skipped ?? 0 };
}

export async function getTenantRegistrationFreeCoins(tenantId: string): Promise<number> {
  const snapshot = await getDoc(doc(db, "tenants", tenantId));
  return Math.max(0, Math.floor(number(snapshot.data()?.walletConfig?.registrationFreeCoins, 10)));
}

export async function getTenantCashoutConfig(tenantId: string): Promise<CashoutConfig> {
  const snapshot = await getDoc(doc(db, "tenants", tenantId));
  const config = snapshot.data()?.walletConfig ?? {}, nested = config.cashout ?? {};
  return {
    creditCost: Math.max(0, number(nested.creditCost ?? config.cashoutCreditCost, 25)),
    cashbackPercentage: Math.min(100, Math.max(0, number(nested.cashbackPercentage ?? config.cashbackPercentage, 80))),
    minimumCredits: Math.max(1, Math.floor(number(nested.minimumCredits ?? config.cashoutMinimumCredits, DEFAULT_MIN_CASHOUT_CREDITS))),
  };
}

export async function listWallets(): Promise<WalletRecord[]> {
  const current = await actor();
  if (current.profile.userType !== "superadmin") throw new Error("Only an active superadmin can list all wallets.");
  const snapshot = await getDocs(collection(db, "wallets"));
  return snapshot.docs.map((row) => mapWalletDoc(row.id, row.data())).sort((a, b) => a.userName.localeCompare(b.userName));
}

export async function listWalletSummary(tenantId?: string): Promise<WalletSummary> {
  const current = await actor();
  if (tenantId) await requireTenant(tenantId);
  else if (current.profile.userType !== "superadmin") throw new Error("A studio is required to summarize wallets.");
  const snapshot = await getDocs(tenantId
    ? query(collection(db, "wallets"), where("tenantId", "==", tenantId))
    : collection(db, "wallets"));
  return snapshot.docs.reduce((totals, row) => ({
    totalIssuedCoins: totals.totalIssuedCoins + number(row.data().totalIssuedCoins),
    totalUtilizedCoins: totals.totalUtilizedCoins + number(row.data().utilizedCoins),
  }), { totalIssuedCoins: 0, totalUtilizedCoins: 0 });
}

export async function listUsersForCoinAssignment(args: { tenantId: string; userType: WalletUserType }): Promise<AdminSelectableUser[]> {
  const current = await actor();
  if (current.profile.userType !== "superadmin") throw new Error("Only an active superadmin can list wallet assignment targets.");
  if (!args.tenantId.trim() || !["company", "professional", "individual"].includes(args.userType)) throw new Error("A valid studio and role are required.");
  const snapshot = await getDocs(query(collection(db, "tenantMemberships"),
    where("tenantId", "==", args.tenantId), where("userType", "==", args.userType), where("status", "==", "active")));
  const activeTargets = snapshot.docs.filter((row) => {
    const membership = row.data();
    return membership.tenantId === args.tenantId && membership.userType === args.userType && membership.status === "active";
  });
  const users = await Promise.all(activeTargets.map(async (row): Promise<AdminSelectableUser | null> => {
    const id = text(row.data().userId);
    if (!id) return null;
    const user = await getDoc(doc(db, "users", id));
    if (!user.exists()) return null;
    return { id, name: text(user.data()?.fullName ?? user.data()?.name) || "User", userType: args.userType, status: "active", tenantId: args.tenantId };
  }));
  return users.filter((user): user is AdminSelectableUser => user !== null).sort((a, b) => a.name.localeCompare(b.name));
}

export type CashoutCreditSummary = { availableCredits: number; redeemableCredits: number; nonRedeemableCredits: number };
export function getCashoutCreditSummary(args: { availableCoins: number; transactions: WalletTransactionRecord[] }): CashoutCreditSummary {
  const availableCredits = Math.max(0, Math.floor(number(args.availableCoins)));
  const eligible = args.transactions.reduce((total, transaction) => {
    const value = Math.max(0, Math.floor(number(transaction.coins)));
    if (["credit", "received"].includes(transaction.transactionType) && isRedeemableSource(transaction.source)) return total + value;
    if (["debit", "sent"].includes(transaction.transactionType)) return total - value;
    return total;
  }, 0);
  const redeemableCredits = Math.min(availableCredits, Math.max(0, eligible));
  return { availableCredits, redeemableCredits, nonRedeemableCredits: availableCredits - redeemableCredits };
}

export async function listWalletTransactionsForUserContext(args: { userIds: string[]; tenantId?: string; includeTreasury?: boolean }): Promise<WalletTransactionRecord[]> {
  const tenantId = args.tenantId?.trim();
  if (!tenantId) throw new Error("A studio is required to list wallet transactions.");
  await requireTenant(tenantId);
  const ids = contextUserIds(args.userIds, tenantId);
  const wallets = await Promise.all(ids.map((userId) => getWalletByUserAndTenant({ userId, tenantId })));
  const walletIds = new Map(wallets.filter((wallet): wallet is WalletRecord => wallet !== null).map((wallet) => [wallet.userId, wallet.id]));
  const snapshots = await Promise.all(ids.map((userId) => getDocs(query(collection(db, "walletTransactions"),
    where("userId", "==", userId), where("tenantId", "==", tenantId)))));
  const records = snapshots.flatMap((snapshot) => snapshot.docs.map((row) => mapTransaction(row.id, row.data())))
    .filter((row) => row.tenantId === tenantId && walletIds.get(row.userId) === row.walletId)
    .filter((row) => args.includeTreasury || !row.walletId.startsWith(TREASURY_WALLET_PREFIX));
  return [...new Map(records.map((row) => [row.id, row])).values()].sort((a, b) => millis(b.createdAt) - millis(a.createdAt));
}

export async function listWalletTransactionsForWallet(walletId: string, tenantId?: string): Promise<WalletTransactionRecord[]> {
  const id = walletId.trim();
  if (!id) throw new Error("A wallet is required.");
  const snapshot = await getDoc(doc(db, "wallets", id));
  if (!snapshot.exists()) throw new Error("Wallet not found.");
  const wallet = mapWalletDoc(snapshot.id, snapshot.data());
  const requestedTenant = tenantId?.trim() || (id.startsWith(TREASURY_WALLET_PREFIX)
    ? id.slice(TREASURY_WALLET_PREFIX.length) : id.includes("::") ? id.slice(0, id.lastIndexOf("::")) : "");
  if (!requestedTenant) throw new Error("A studio is required to resolve this legacy wallet.");
  const current = await requireTenant(requestedTenant);
  if (wallet.tenantId !== requestedTenant) throw new Error("Wallet does not match the requested studio.");
  if (id.startsWith(TREASURY_WALLET_PREFIX)) {
    if (current.profile.userType !== "superadmin") throw new Error("Only an active superadmin can read treasury transactions.");
  } else await authorizeWallet(wallet.userId, requestedTenant);
  const transactions = await getDocs(query(collection(db, "walletTransactions"),
    where("walletId", "==", id), where("tenantId", "==", requestedTenant)));
  return transactions.docs.map((row) => mapTransaction(row.id, row.data()))
    .filter((row) => row.walletId === id && row.tenantId === requestedTenant && row.userId === wallet.userId)
    .sort((a, b) => millis(b.createdAt) - millis(a.createdAt));
}

function mapCashout(id: string, data: Record<string, unknown>): CashoutRequest {
  return {
    ...data, id, tenantId: text(data.tenantId), requesterUserId: text(data.requesterUserId),
    requesterName: text(data.requesterName), requesterUserType: (data.requesterUserType as CashoutRequest["requesterUserType"]) ?? "professional",
    creditsRequested: number(data.creditsRequested), creditCost: number(data.creditCost),
    cashbackPercentage: number(data.cashbackPercentage), grossAmountRs: number(data.grossAmountRs), payoutAmountRs: number(data.payoutAmountRs),
    status: (data.status as CashoutRequest["status"]) ?? "pending",
  };
}
const sortRequests = <T extends { status: string; createdAt?: WalletRecord["createdAt"] }>(rows: T[]): T[] =>
  rows.sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending") || millis(b.createdAt) - millis(a.createdAt));

export async function listCashoutRequests(args?: { tenantId?: string; requesterUserId?: string }): Promise<CashoutRequest[]> {
  const current = await actor();
  const tenantId = args?.tenantId?.trim();
  if (current.profile.userType !== "superadmin" && !tenantId) throw new Error("A studio is required to list cashout requests.");
  if (tenantId) await requireTenant(tenantId);
  if (args?.requesterUserId && tenantId) await authorizeWallet(args.requesterUserId, tenantId);
  const filters = [];
  if (tenantId) filters.push(where("tenantId", "==", tenantId));
  if (args?.requesterUserId) filters.push(where("requesterUserId", "==", args.requesterUserId));
  const snapshot = await getDocs(query(collection(db, "cashoutRequests"), ...filters));
  return sortRequests(snapshot.docs.map((row) => mapCashout(row.id, row.data()))
    .filter((row) => (!tenantId || row.tenantId === tenantId) && (!args?.requesterUserId || row.requesterUserId === args.requesterUserId)));
}

export async function listCashoutRequestsForUserContext(args: { userIds: string[]; tenantId?: string }): Promise<CashoutRequest[]> {
  const rows = await Promise.all(contextUserIds(args.userIds, args.tenantId ?? "").map((requesterUserId) =>
    listCashoutRequests({ requesterUserId, tenantId: args.tenantId })));
  return sortRequests([...new Map(rows.flat().map((row) => [row.id, row])).values()]);
}

async function notifyCashout(tenantId: string, userId: string, notificationType: NotificationCategory, variables: Record<string, string | number>, requestId: string) {
  try {
    await sendNotificationToUser({ tenantId, userId, notificationType, templateVariables: variables, metadata: { requestId } });
  } catch { /* Notification delivery must not change a committed wallet result. */ }
}

export async function createCashoutRequest(args: { tenantId: string; requesterUserId: string; requesterName: string; creditsRequested: number; requestComment?: string }): Promise<string> {
  const result = await call<{ requestId: string; payoutAmountRs: number }>("submitMemberCashout", { ...args, operationId: crypto.randomUUID() });
  await notifyCashout(args.tenantId, args.requesterUserId, "cashoutRequested", { recipientName: args.requesterName, creditsRequested: args.creditsRequested, payoutAmountRs: result.payoutAmountRs }, result.requestId);
  try {
    await sendAdminAlertToMasterSuperadmin({ tenantId: args.tenantId, notificationType: "adminCashoutAlert", templateVariables: { tenantName: args.tenantId }, metadata: { requestId: result.requestId } });
  } catch { /* Notification delivery must not change a committed wallet result. */ }
  return result.requestId;
}

async function requestContext(collectionName: string, requestId: string): Promise<Record<string, unknown> & { tenantId: string }> {
  const snapshot = await getDoc(doc(db, collectionName, requestId.trim()));
  if (!snapshot.exists()) throw new Error("Request not found.");
  const row = snapshot.data();
  const tenantId = text(row.tenantId);
  if (!tenantId) throw new Error("Request studio is missing.");
  return { ...row, tenantId };
}

export async function approveCashoutRequest(args: { requestId: string; approvedBy: string; comment?: string }): Promise<void> {
  const row = await requestContext("cashoutRequests", args.requestId);
  await call("decideMemberCashout", { requestId: args.requestId, tenantId: row.tenantId, decision: "approved", comment: args.comment });
  await notifyCashout(row.tenantId, text(row.requesterUserId), "cashoutApproved", { recipientName: text(row.requesterName), payoutAmountRs: number(row.payoutAmountRs), payoutReference: `placeholder_${args.requestId}` }, args.requestId);
}

export async function denyCashoutRequest(args: { requestId: string; deniedBy: string; reason: string }): Promise<void> {
  const row = await requestContext("cashoutRequests", args.requestId);
  await call("decideMemberCashout", { requestId: args.requestId, tenantId: row.tenantId, decision: "denied", reason: args.reason });
  await notifyCashout(row.tenantId, text(row.requesterUserId), "cashoutDenied", { recipientName: text(row.requesterName), reason: args.reason }, args.requestId);
}

function mapCoinRequest(id: string, data: Record<string, unknown>): CoinRequest {
  return {
    ...data, id, tenantId: text(data.tenantId), requesterProfessionalId: text(data.requesterProfessionalId),
    requesterName: text(data.requesterName), companyId: text(data.companyId), companyName: text(data.companyName),
    amount: number(data.amount), status: (data.status as CoinRequest["status"]) ?? "pending",
    createdAt: data.createdAt as CoinRequest["createdAt"], updatedAt: data.updatedAt as CoinRequest["updatedAt"],
  };
}

export async function requestCoins(args: { tenantId: string; professionalId: string; professionalName: string; companyId: string; companyName: string; amount: number; message?: string }): Promise<string> {
  const result = await call<{ requestId: string }>("submitMemberCoinRequest", { ...args, operationId: crypto.randomUUID() });
  try {
    await sendNotificationToUser({ tenantId: args.tenantId, userId: args.professionalId, notificationType: "coinRequestSubmitted", templateVariables: { recipientName: args.professionalName, amount: args.amount }, metadata: { requestId: result.requestId } });
  } catch { /* Notification delivery must not change a committed wallet result. */ }
  return result.requestId;
}

async function filterCoinRequests(rows: CoinRequest[], allowedIds: string[], kind: "company" | "professional"): Promise<CoinRequest[]> {
  const current = await actor();
  const checked = await Promise.all(rows.map(async (row) => {
    const owner = kind === "company" ? row.companyId : row.requesterProfessionalId;
    if (!allowedIds.includes(owner) || !row.tenantId || (current.profile.userType !== "superadmin" && owner !== current.uid)) return null;
    const [company, professional] = await Promise.all([membership(row.companyId, row.tenantId), membership(row.requesterProfessionalId, row.tenantId)]);
    if (company?.userType !== "company" || professional?.userType !== "professional" || professional.associatedCompanyId !== row.companyId) return null;
    return row;
  }));
  return sortRequests(checked.filter((row): row is CoinRequest => row !== null));
}

export async function getCoinRequestsForCompany(companyId: string): Promise<CoinRequest[]> {
  return getCoinRequestsForCompanyContext([companyId]);
}
export async function getCoinRequestsForCompanyContext(companyIds: string[]): Promise<CoinRequest[]> {
  const ids = [...new Set(companyIds.map(text).filter(Boolean))];
  const snapshots = await Promise.all(ids.map((id) => getDocs(query(collection(db, "coinRequests"), where("companyId", "==", id)))));
  const rows = snapshots.flatMap((snapshot) => snapshot.docs.map((row) => mapCoinRequest(row.id, row.data())));
  return filterCoinRequests([...new Map(rows.map((row) => [row.id, row])).values()], ids, "company");
}
export async function getCoinRequestsForProfessional(professionalId: string): Promise<CoinRequest[]> {
  if (!professionalId.trim()) return [];
  const snapshot = await getDocs(query(collection(db, "coinRequests"), where("requesterProfessionalId", "==", professionalId)));
  return filterCoinRequests(snapshot.docs.map((row) => mapCoinRequest(row.id, row.data())), [professionalId], "professional");
}
export async function approveCoinRequest(args: { requestId: string; approvedBy: string; comment?: string }): Promise<void> {
  const row = await requestContext("coinRequests", args.requestId);
  await call("decideMemberCoinRequest", { tenantId: row.tenantId, requestId: args.requestId, decision: "approved", comment: args.comment });
  try {
    await sendNotificationToUser({ tenantId: row.tenantId, userId: text(row.requesterProfessionalId), notificationType: "coinRequestApproved", templateVariables: { recipientName: text(row.requesterName), amount: number(row.amount) }, metadata: { requestId: args.requestId } });
  } catch { /* Notification delivery must not change a committed wallet result. */ }
}
export async function denyCoinRequest(args: { requestId: string; deniedBy: string; reason?: string }): Promise<void> {
  const row = await requestContext("coinRequests", args.requestId);
  await call("decideMemberCoinRequest", { tenantId: row.tenantId, requestId: args.requestId, decision: "denied", comment: args.reason });
  try {
    await sendNotificationToUser({ tenantId: row.tenantId, userId: text(row.requesterProfessionalId), notificationType: "coinRequestDenied", templateVariables: { recipientName: text(row.requesterName), reason: args.reason || "Request denied" }, metadata: { requestId: args.requestId } });
  } catch { /* Notification delivery must not change a committed wallet result. */ }
}
