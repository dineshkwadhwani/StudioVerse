import "server-only";
import { adminDb } from "@/server/db";
import { getActiveTenantMembership } from "@/server/tenant-membership";
import { collection, doc, query, serverTimestamp, where, type DocumentData, type Transaction } from "@/lib/db/firestore";
import { FnError, requireSuperadmin, str, type FnCaller, type FnHandler } from "@/server/functions/types";
import { isRedeemableSource } from "@/constants/wallet";
import { resolveWalletInTransaction, type ResolvedWallet } from "./treasury";

function coins(value: unknown, allowZero = false): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < (allowZero ? 0 : 1)) {
    throw new FnError("invalid-argument", "Credits must be a valid whole number.");
  }
  return parsed;
}

function operationId(value: unknown): string {
  const id = str(value);
  if (!/^[a-zA-Z0-9-]{16,80}$/.test(id)) {
    throw new FnError("invalid-argument", "A valid wallet operation id is required.");
  }
  return id;
}

function tenant(data: DocumentData): string {
  const id = str(data.tenantId);
  if (!id) throw new FnError("invalid-argument", "A studio is required.");
  return id;
}

async function member(userId: string, tenantId: string) {
  const membership = await getActiveTenantMembership(userId, tenantId);
  if (!membership) throw new FnError("permission-denied", "An active studio membership is required.");
  return membership;
}

async function identity(userId: string) {
  const snapshot = await adminDb.getDoc(doc({}, "users", userId));
  if (!snapshot.exists()) throw new FnError("not-found", "User profile not found.");
  return snapshot.data() ?? {};
}

function balance(data: DocumentData, field: string): number {
  const value = Number(data[field] ?? 0);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new FnError("failed-precondition", "Wallet balances are invalid.");
  }
  return value;
}

function addBalance(data: DocumentData, field: string, amount: number): number {
  const result = balance(data, field) + amount;
  if (!Number.isSafeInteger(result)) throw new FnError("failed-precondition", "Wallet balance limit exceeded.");
  return result;
}

function ledger(
  tx: Transaction,
  wallet: ResolvedWallet,
  args: { userId: string; tenantId: string; userType: string; actorId: string; amount: number; type: string; source: string; reason: string; extra?: DocumentData; id?: string },
) {
  const ref = args.id ? doc({}, "walletTransactions", args.id) : doc(collection({}, "walletTransactions"));
  tx.set(ref, {
    ...args.extra,
    walletId: wallet.id, userId: args.userId, tenantId: args.tenantId,
    userType: args.userType, userName: str(wallet.data.userName) || "User",
    transactionType: args.type, coins: args.amount, source: args.source,
    reason: args.reason, createdBy: args.actorId, createdAt: serverTimestamp(),
  });
  return ref.id;
}

async function existingWallet(tx: Transaction, userId: string, tenantId: string) {
  const wallet = await resolveWalletInTransaction(tx, userId, tenantId);
  if (!wallet.exists) throw new FnError("not-found", "Wallet not found for this studio.");
  return wallet;
}

export const initializeMemberWallet: FnHandler = async (data, caller) => {
  const tenantId = tenant(data);
  const targetId = str(data.userId) || caller.uid;
  if (targetId !== caller.uid) requireSuperadmin(caller);
  const [membership, user] = await Promise.all([member(targetId, tenantId), identity(targetId)]);
  return adminDb.runTransaction({}, async (tx) => {
    const wallet = await resolveWalletInTransaction(tx, targetId, tenantId);
    if (wallet.exists) return { status: "exists", walletId: wallet.id };
    tx.set(wallet.ref, {
      userId: targetId, tenantId, userType: membership.userType,
      userName: str(user.fullName ?? user.name) || "User",
      totalIssuedCoins: 0, availableCoins: 0, utilizedCoins: 0,
      createdBy: caller.uid, updatedBy: caller.uid,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    return { status: "created", walletId: wallet.id };
  });
};

export const allocateMemberCoins: FnHandler = async (data, caller) => {
  requireSuperadmin(caller);
  const tenantId = tenant(data);
  const userId = str(data.userId);
  const amount = coins(data.coinsToAssign);
  const operation = operationId(data.operationId);
  const [membership, user] = await Promise.all([member(userId, tenantId), identity(userId)]);
  return adminDb.runTransaction({}, async (tx) => {
    const wallet = await resolveWalletInTransaction(tx, userId, tenantId);
    const transactionRef = doc({}, "walletTransactions", `${tenantId}::${userId}::admin-allocation::${operation}`);
    const prior = await tx.get(transactionRef);
    if (prior.exists()) {
      const row = prior.data() ?? {};
      if (row.walletId !== wallet.id || row.coins !== amount || row.createdBy !== caller.uid) {
        throw new FnError("failed-precondition", "Allocation does not match the recorded operation.");
      }
      return { status: "already-credited", walletId: wallet.id, transactionId: transactionRef.id };
    }
    tx.set(wallet.ref, {
      userId, tenantId, userType: membership.userType, userName: str(user.fullName ?? user.name) || "User",
      totalIssuedCoins: addBalance(wallet.data, "totalIssuedCoins", amount),
      availableCoins: addBalance(wallet.data, "availableCoins", amount),
      utilizedCoins: balance(wallet.data, "utilizedCoins"),
      createdBy: wallet.data.createdBy ?? caller.uid, updatedBy: caller.uid,
      createdAt: wallet.data.createdAt ?? serverTimestamp(), updatedAt: serverTimestamp(),
    }, { merge: true });
    tx.set(transactionRef, {
      walletId: wallet.id, userId, tenantId, userType: membership.userType,
      userName: str(user.fullName ?? user.name) || "User", createdBy: caller.uid,
      coins: amount, transactionType: "credit", source: "admin-allocation",
      reason: "Manual admin allocation", createdAt: serverTimestamp(),
    });
    return { status: "credited", walletId: wallet.id, transactionId: transactionRef.id };
  });
};

export const debitMemberCredits: FnHandler = async () => {
  throw new FnError("failed-precondition", "Development-plan charges are applied atomically when creating a plan. Refresh and retry.");
};

export const submitMemberCoinRequest: FnHandler = async (data, caller) => {
  const tenantId = tenant(data);
  const membership = await member(caller.uid, tenantId);
  const companyId = membership.associatedCompanyId;
  if (membership.userType !== "professional" || !companyId || str(data.companyId) !== companyId) {
    throw new FnError("permission-denied", "An associated professional membership is required.");
  }
  const company = await member(companyId, tenantId);
  if (company.userType !== "company") throw new FnError("failed-precondition", "Associated company is unavailable.");
  const amount = coins(data.amount);
  const operation = operationId(data.operationId);
  const [user, companyUser] = await Promise.all([identity(caller.uid), identity(companyId)]);
  const request = doc({}, "coinRequests", `${tenantId}::${caller.uid}::${operation}`);
  return adminDb.runTransaction({}, async (tx) => {
    const prior = await tx.get(request);
    if (prior.exists()) {
      const row = prior.data() ?? {};
      if (row.tenantId !== tenantId || row.requesterProfessionalId !== caller.uid ||
        row.companyId !== companyId || row.amount !== amount) {
        throw new FnError("failed-precondition", "Coin request does not match the recorded operation.");
      }
      return { requestId: request.id };
    }
    tx.set(request, {
      tenantId, requesterProfessionalId: caller.uid, requesterName: str(user.fullName) || "User",
      companyId, companyName: company.companyName || str(companyUser.fullName),
      amount, message: str(data.message).slice(0, 2000), status: "pending",
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    return { requestId: request.id };
  });
};

async function coinParticipants(data: DocumentData, caller: FnCaller) {
  const tenantId = tenant(data);
  const companyId = str(data.companyId);
  const professionalId = str(data.requesterProfessionalId);
  const [company, professional] = await Promise.all([member(companyId, tenantId), member(professionalId, tenantId)]);
  if (company.userType !== "company" || professional.userType !== "professional" ||
    professional.associatedCompanyId !== companyId || companyId === professionalId) {
    throw new FnError("failed-precondition", "Coin request memberships or associations are invalid.");
  }
  if (caller.uid !== companyId) requireSuperadmin(caller);
  return { tenantId, companyId, professionalId, company, professional };
}

export const decideMemberCoinRequest: FnHandler = async (data, caller) => {
  const requestId = str(data.requestId);
  const decision = str(data.decision);
  if (!requestId || !["approved", "denied"].includes(decision)) {
    throw new FnError("invalid-argument", "A request and valid decision are required.");
  }
  const tenantId = tenant(data);
  return adminDb.runTransaction({}, async (tx) => {
    const requestRef = doc({}, "coinRequests", requestId);
    const request = await tx.get(requestRef);
    if (!request.exists()) throw new FnError("not-found", "Coin request not found.");
    const row = request.data() ?? {};
    if (str(row.tenantId) !== tenantId) throw new FnError("permission-denied", "Request belongs to another studio.");
    const participants = await coinParticipants(row, caller);
    if (row.status !== "pending") throw new FnError("failed-precondition", "Coin request is no longer pending.");
    const amount = coins(row.amount);
    let senderTransactionId: string | null = null;
    let recipientTransactionId: string | null = null;
    if (decision === "approved") {
      const sender = await existingWallet(tx, participants.companyId, tenantId);
      const recipient = await existingWallet(tx, participants.professionalId, tenantId);
      const available = balance(sender.data, "availableCoins");
      if (available < amount) throw new FnError("failed-precondition", "Insufficient company wallet credits.");
      tx.update(sender.ref, {
        availableCoins: available - amount, utilizedCoins: addBalance(sender.data, "utilizedCoins", amount),
        updatedBy: caller.uid, updatedAt: serverTimestamp(),
      });
      tx.update(recipient.ref, {
        availableCoins: addBalance(recipient.data, "availableCoins", amount),
        totalIssuedCoins: addBalance(recipient.data, "totalIssuedCoins", amount),
        updatedBy: caller.uid, updatedAt: serverTimestamp(),
      });
      const base = { tenantId, actorId: caller.uid, amount, source: "company-transfer", reason: `Coin request ${requestId}` };
      senderTransactionId = ledger(tx, sender, { ...base, userId: participants.companyId, userType: "company", type: "sent" });
      recipientTransactionId = ledger(tx, recipient, { ...base, userId: participants.professionalId, userType: "professional", type: "received" });
    }
    tx.update(requestRef, {
      status: decision, approvalComment: str(data.comment).slice(0, 2000),
      ...(decision === "approved"
        ? { approvedBy: caller.uid, approvedAt: serverTimestamp(), senderTransactionId, recipientTransactionId }
        : { deniedBy: caller.uid, deniedAt: serverTimestamp() }),
      updatedAt: serverTimestamp(),
    });
    return { status: decision, senderTransactionId, recipientTransactionId };
  });
};

function cashoutConfig(tenantData: DocumentData) {
  const config = tenantData.walletConfig ?? {};
  const nested = config.cashout ?? {};
  const creditCost = Number(nested.creditCost ?? config.cashoutCreditCost ?? 25);
  const cashbackPercentage = Number(nested.cashbackPercentage ?? config.cashbackPercentage ?? 80);
  const minimumCredits = coins(nested.minimumCredits ?? config.cashoutMinimumCredits ?? 40);
  if (!Number.isFinite(creditCost) || creditCost < 0 || !Number.isFinite(cashbackPercentage) ||
    cashbackPercentage < 0 || cashbackPercentage > 100) {
    throw new FnError("failed-precondition", "Studio cashout configuration is invalid.");
  }
  return { creditCost, cashbackPercentage, minimumCredits };
}

export const submitMemberCashout: FnHandler = async (data, caller) => {
  const tenantId = tenant(data);
  if (str(data.requesterUserId) && str(data.requesterUserId) !== caller.uid) {
    throw new FnError("permission-denied", "Cashout requests must be submitted by the wallet owner.");
  }
  const operation = operationId(data.operationId);
  const membership = await member(caller.uid, tenantId);
  if (membership.userType !== "company" &&
    !(membership.userType === "professional" && !membership.associatedCompanyId)) {
    throw new FnError("permission-denied", "Cashout requires a company or independent professional membership.");
  }
  const tenantSnap = await adminDb.getDoc(doc({}, "tenants", tenantId));
  if (!tenantSnap.exists()) throw new FnError("not-found", "Studio not found.");
  const config = cashoutConfig(tenantSnap.data() ?? {});
  const amount = coins(data.creditsRequested);
  if (amount < config.minimumCredits) throw new FnError("invalid-argument", `Minimum ${config.minimumCredits} credits are required.`);
  const user = await identity(caller.uid);
  return adminDb.runTransaction({}, async (tx) => {
    const requestRef = doc({}, "cashoutRequests", `${tenantId}::${caller.uid}::${operation}`);
    const prior = await tx.get(requestRef);
    if (prior.exists()) {
      const row = prior.data() ?? {};
      if (row.tenantId !== tenantId || row.requesterUserId !== caller.uid || row.creditsRequested !== amount) {
        throw new FnError("failed-precondition", "Cashout request does not match the recorded operation.");
      }
      return { requestId: requestRef.id, payoutAmountRs: row.payoutAmountRs };
    }
    const wallet = await existingWallet(tx, caller.uid, tenantId);
    const history = await adminDb.getDocs(query(collection({}, "walletTransactions"),
      where("walletId", "==", wallet.id), where("tenantId", "==", tenantId), where("userId", "==", caller.uid)));
    let redeemable = 0;
    for (const entry of history.docs) {
      const row = entry.data();
      const value = coins(row.coins, true);
      if (["credit", "received"].includes(row.transactionType) && isRedeemableSource(row.source)) redeemable += value;
      if (["debit", "sent"].includes(row.transactionType)) redeemable -= value;
    }
    const available = balance(wallet.data, "availableCoins");
    if (available < amount || Math.min(available, Math.max(0, redeemable)) < amount) {
      throw new FnError("failed-precondition", "Insufficient redeemable wallet credits.");
    }
    tx.update(wallet.ref, {
      availableCoins: available - amount, utilizedCoins: addBalance(wallet.data, "utilizedCoins", amount),
      updatedBy: caller.uid, updatedAt: serverTimestamp(),
    });
    const transactionId = ledger(tx, wallet, {
      userId: caller.uid, tenantId, userType: membership.userType, actorId: caller.uid,
      amount, type: "debit", source: "cashout", reason: `Cashout request ${requestRef.id}`,
      extra: { activityId: requestRef.id },
    });
    const grossAmountRs = Math.round(amount * config.creditCost * 100) / 100;
    const payoutAmountRs = Math.round(grossAmountRs * config.cashbackPercentage) / 100;
    if (!Number.isSafeInteger(Math.round(grossAmountRs * 100)) ||
      !Number.isSafeInteger(Math.round(payoutAmountRs * 100))) {
      throw new FnError("failed-precondition", "Cashout amount exceeds the supported limit.");
    }
    tx.set(requestRef, {
      tenantId, requesterUserId: caller.uid, requesterName: str(user.fullName) || "User",
      requesterUserType: membership.userType, requesterCompanyName: membership.companyName ?? "",
      requesterAssociatedCompanyId: membership.associatedCompanyId,
      creditsRequested: amount, ...config, grossAmountRs,
      payoutAmountRs,
      requestComment: str(data.requestComment).slice(0, 2000), status: "pending",
      walletId: wallet.id, walletTransactionId: transactionId,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    return { requestId: requestRef.id, payoutAmountRs };
  });
};

export const decideMemberCashout: FnHandler = async (data, caller) => {
  requireSuperadmin(caller);
  const tenantId = tenant(data);
  const requestId = str(data.requestId);
  const decision = str(data.decision);
  if (!requestId || !["approved", "denied"].includes(decision)) {
    throw new FnError("invalid-argument", "A request and valid decision are required.");
  }
  if (decision === "denied" && !str(data.reason)) throw new FnError("invalid-argument", "A denial reason is required.");
  return adminDb.runTransaction({}, async (tx) => {
    const requestRef = doc({}, "cashoutRequests", requestId);
    const request = await tx.get(requestRef);
    if (!request.exists()) throw new FnError("not-found", "Cashout request not found.");
    const row = request.data() ?? {};
    if (str(row.tenantId) !== tenantId) throw new FnError("permission-denied", "Request belongs to another studio.");
    if (row.status !== "pending") throw new FnError("failed-precondition", "Cashout request is no longer pending.");
    const userId = str(row.requesterUserId);
    const membership = await member(userId, tenantId);
    const amount = coins(row.creditsRequested);
    const debitId = str(row.walletTransactionId);
    if (!debitId) throw new FnError("failed-precondition", "Cashout debit transaction is missing.");
    const wallet = await existingWallet(tx, userId, tenantId);
    const debit = await tx.get(doc({}, "walletTransactions", debitId));
    const debitData = debit.data() ?? {};
    if (!debit.exists() || debitData.walletId !== wallet.id || debitData.userId !== userId ||
      debitData.tenantId !== tenantId || debitData.source !== "cashout" ||
      debitData.transactionType !== "debit" || coins(debitData.coins) !== amount) {
      throw new FnError("failed-precondition", "Cashout debit transaction does not match the request.");
    }
    let refundTransactionId: string | null = null;
    if (decision === "denied") {
      const refundId = `${debitId}::refund`;
      if ((await tx.get(doc({}, "walletTransactions", refundId))).exists()) {
        throw new FnError("failed-precondition", "This cashout debit was already refunded.");
      }
      const utilized = balance(wallet.data, "utilizedCoins");
      if (utilized < amount) throw new FnError("failed-precondition", "Cashout refund balance is inconsistent.");
      tx.update(wallet.ref, {
        availableCoins: addBalance(wallet.data, "availableCoins", amount), utilizedCoins: utilized - amount,
        updatedBy: caller.uid, updatedAt: serverTimestamp(),
      });
      refundTransactionId = ledger(tx, wallet, {
        userId, tenantId, userType: membership.userType, actorId: caller.uid,
        amount, type: "credit", source: "cashout", reason: `Cashout denied: ${str(data.reason)}`,
        id: refundId,
        extra: { activityId: requestId, linkedTransactionId: debitId },
      });
    }
    tx.update(requestRef, {
      status: decision, updatedAt: serverTimestamp(),
      ...(decision === "approved"
        ? { approvedBy: caller.uid, approvedAt: serverTimestamp(), approvalComment: str(data.comment),
          payoutStatus: "queued_placeholder", payoutProvider: "razorpay", payoutReference: `placeholder_${requestId}` }
        : { deniedBy: caller.uid, deniedAt: serverTimestamp(), denialReason: str(data.reason), refundTransactionId }),
    });
    return { status: decision, refundTransactionId };
  });
};

export { coins, operationId, tenant, member, identity, balance, addBalance, ledger, existingWallet };
