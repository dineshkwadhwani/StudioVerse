import "server-only";
import { adminDb } from "@/server/db";
import { collection, doc, query, serverTimestamp, where, type DocumentData, type Transaction } from "@/lib/db/firestore";
import { FnError, requireSuperadmin, str, type FnHandler } from "@/server/functions/types";
import { addBalance, balance, coins, existingWallet, identity, ledger, member, operationId } from "./mutations";

type Kind = "program" | "event" | "assessment";
function resourceTable(value: unknown) {
  const table = ({ program: "programs", event: "events", assessment: "assessments" } as Record<string, string>)[str(value)];
  if (!table) throw new FnError("invalid-argument", "A valid resource type is required.");
  return table;
}

async function configuredPackage(tx: Transaction, tenantId: string, id: string, type: "promotion" | "listing" | "bot"): Promise<DocumentData & { id: string }> {
  if (!id) throw new FnError("failed-precondition", "A package is required.");
  const configuration = await tx.get(doc({}, "earningPackages", tenantId));
  const packages = configuration.data()?.[`${type}Packages`];
  const configured = Array.isArray(packages) ? packages.find((row: DocumentData) => row.id === id) : undefined;
  const legacy = configured ? null : await tx.get(doc({}, type === "bot" ? "botHeroPackages" : `${type}Packages`, id));
  const row: DocumentData | undefined = configured ?? (legacy?.exists() ? legacy.data() : undefined);
  if (!row || (row.tenantId && row.tenantId !== tenantId) ||
      (type === "bot" ? row.active !== true : row.status !== "active")) {
    throw new FnError("failed-precondition", "An active package in this studio is required.");
  }
  return { ...row, id };
}

async function debit(
  tx: Transaction, userId: string, tenantId: string, amount: number, actorId: string,
  source: string, activityId: string, reason: string,
) {
  if (!amount) return "";
  const membership = await member(userId, tenantId);
  const wallet = await existingWallet(tx, userId, tenantId);
  const available = balance(wallet.data, "availableCoins");
  if (available < amount) throw new FnError("failed-precondition", "Insufficient wallet credits.");
  tx.update(wallet.ref, {
    availableCoins: available - amount, utilizedCoins: addBalance(wallet.data, "utilizedCoins", amount),
    updatedBy: actorId, updatedAt: serverTimestamp(),
  });
  return ledger(tx, wallet, {
    userId, tenantId, userType: membership.userType, actorId, amount, type: "debit", source, reason,
    extra: { activityId },
  });
}

async function verifiedDebit(tx: Transaction, transactionId: string, userId: string, tenantId: string, amount: number, source: string, activityId: string) {
  const wallet = await existingWallet(tx, userId, tenantId);
  const snapshot = await tx.get(doc({}, "walletTransactions", transactionId));
  const row = snapshot.data() ?? {};
  if (!snapshot.exists() || row.transactionType !== "debit" || row.coins !== amount ||
      row.userId !== userId || row.tenantId !== tenantId || row.walletId !== wallet.id ||
      row.source !== source || row.activityId !== activityId) {
    throw new FnError("failed-precondition", "The original studio charge could not be verified.");
  }
  return wallet;
}

async function refund(
  tx: Transaction, transactionId: string, userId: string, tenantId: string, amount: number,
  actorId: string, source: string, activityId: string, reason: string,
) {
  const membership = await member(userId, tenantId);
  const wallet = await verifiedDebit(tx, transactionId, userId, tenantId, amount, source, activityId);
  const marker = doc({}, "walletTransactions", `${transactionId}::refund`);
  if ((await tx.get(marker)).exists()) throw new FnError("failed-precondition", "This charge was already refunded.");
  const utilized = balance(wallet.data, "utilizedCoins");
  if (utilized < amount) throw new FnError("failed-precondition", "Wallet utilization does not match the refund.");
  tx.update(wallet.ref, {
    availableCoins: addBalance(wallet.data, "availableCoins", amount), utilizedCoins: utilized - amount,
    updatedBy: actorId, updatedAt: serverTimestamp(),
  });
  tx.set(marker, {
    walletId: wallet.id, userId, tenantId, userType: membership.userType,
    userName: str(wallet.data.userName), transactionType: "credit", coins: amount, source,
    activityId, originalTransactionId: transactionId, linkedTransactionId: transactionId,
    reason, createdBy: actorId, createdAt: serverTimestamp(),
  });
  return marker.id;
}

function endDate(start: Date, value: unknown, unit: unknown) {
  const count = coins(value);
  if (count > 3660 || !["days", "weeks", "months"].includes(str(unit))) {
    throw new FnError("failed-precondition", "Package duration is invalid.");
  }
  const end = new Date(start);
  if (unit === "months") end.setUTCMonth(end.getUTCMonth() + count);
  else end.setUTCDate(end.getUTCDate() + count * (unit === "weeks" ? 7 : 1));
  if (!Number.isFinite(end.getTime())) throw new FnError("invalid-argument", "A valid start date is required.");
  return end;
}

export const manageResourcePlacement: FnHandler = async (data, caller) => {
  const table = resourceTable(data.resourceType);
  const kind = str(data.resourceType) as Kind;
  const id = str(data.resourceId);
  const mode = str(data.mode);
  const decision = str(data.decision);
  if (!id || !["promotion", "listing"].includes(mode) ||
      !["submit", "approve", "deny"].includes(decision) || (mode === "listing" && decision === "submit")) {
    throw new FnError("invalid-argument", "Invalid placement operation.");
  }
  if (decision === "approve") requireSuperadmin(caller);
  return adminDb.runTransaction({}, async (tx) => {
    const ref = doc({}, table, id);
    const snapshot = await tx.get(ref);
    if (!snapshot.exists()) throw new FnError("not-found", "Resource not found.");
    const row = snapshot.data() ?? {};
    const tenantId = str(row.tenantId);
    if (!tenantId) throw new FnError("failed-precondition", "The resource has no studio.");
    const requesterId = str(row.createdBy);
    const admin = caller.profile?.userType === "superadmin" && caller.profile.status === "active";
    if (!admin && caller.profile?.tenantId !== tenantId) {
      throw new FnError("permission-denied", "The resource belongs to another selected studio.");
    }
    if (decision === "deny" && !admin && (requesterId !== caller.uid || mode !== "promotion" ||
        Number(row.promotionCharge?.creditsDeducted ?? 0) > 0 || str(row.promotionChargeTxId))) {
      throw new FnError("permission-denied", "Only an active superadmin can deny a charged request.");
    }
    const requester = await identity(requesterId);
    const platform = requester.userType === "superadmin" && requester.status === "active" && row.ownershipScope === "platform";
    if (!platform) {
      const membership = await member(requesterId, tenantId);
      if (!["company", "professional"].includes(membership.userType)) throw new FnError("permission-denied", "A company or professional membership is required.");
    }
    if (decision === "submit" && requesterId !== caller.uid) {
      throw new FnError("permission-denied", "Only the resource creator may submit its promotion charge.");
    }
    const status = mode === "promotion" ? row.promotionStatus : row.listingStatus;
    if (decision === "approve" && status === (mode === "promotion" ? "promoted" : "approved")) {
      return { status: "already-approved", tenantId, requesterId, resourceName: str(row.name) };
    }
    if (status !== "requested" && !(mode === "listing" && row.publicationState === "pending_publication_review")) {
      throw new FnError("failed-precondition", "Only a pending placement request can be processed.");
    }
    const charge = row.promotionCharge ?? {};
    const priorAmount = coins(charge.creditsDeducted ?? 0, true);
    const priorUser = str(charge.userId ?? charge.requesterId) || requesterId;
    const priorTransaction = str(row.promotionChargeTxId);
    if (mode === "promotion" && priorAmount > 0) {
      if (priorUser !== requesterId) throw new FnError("failed-precondition", "Promotion charge owner does not match its resource.");
      await verifiedDebit(tx, priorTransaction, requesterId, tenantId, priorAmount, "promotion", id);
    }
    if (decision === "deny") {
      let refundTransactionId = "";
      if (mode === "promotion" && priorAmount > 0) {
        refundTransactionId = await refund(tx, priorTransaction, requesterId, tenantId, priorAmount, caller.uid, "promotion", id, "Promotion request denied");
      }
      tx.update(ref, mode === "listing" ? {
        status: "draft", publicationState: "rejected_publication", listingStatus: "rejected",
        updatedBy: caller.uid, updatedAt: serverTimestamp(),
      } : {
        promoted: false, promotionStatus: "none", promotionPackageId: null,
        promotionCharge: null, promotionChargeTxId: null, promotionRefundTransactionId: refundTransactionId,
        promotionDeniedBy: caller.uid, promotionDeniedAt: serverTimestamp(),
        updatedBy: caller.uid, updatedAt: serverTimestamp(),
      });
      return { status: "denied", tenantId, requesterId, resourceName: str(row.name) };
    }
    const pkg = platform && mode === "listing" && !str(row.listingPackageId)
      ? { id: "", resourceType: kind, costCredits: 0 }
      : await configuredPackage(tx, tenantId, str(row[`${mode}PackageId`]), mode as "promotion" | "listing");
    if (pkg.resourceType !== kind) throw new FnError("failed-precondition", "Package type does not match the resource.");
    const amount = platform ? 0 : coins(pkg.costCredits, true);
    if (mode === "promotion" && priorAmount > 0 && (charge.packageId !== pkg.id || priorAmount !== amount)) {
      throw new FnError("failed-precondition", "The package changed after charging. Deny this request before resubmitting.");
    }
    const transactionId = mode === "promotion" && priorAmount > 0 ? priorTransaction :
      await debit(tx, requesterId, tenantId, amount, caller.uid, mode, id, `${mode === "listing" ? "Listing" : "Promotion"} package: ${str(pkg.name)}`);
    if (mode === "listing") {
      tx.update(ref, {
        status: "published", publicationState: "published", listingStatus: "approved",
        listingChargeTxId: transactionId, listingApprovedBy: caller.uid,
        updatedBy: caller.uid, updatedAt: serverTimestamp(), publishedAt: serverTimestamp(),
      });
    } else {
      const start = data.startsAt ? new Date(str(data.startsAt)) : new Date();
      const end = endDate(start, pkg.durationValue, pkg.durationUnit);
      tx.update(ref, {
        promotionCharge: { creditsDeducted: amount, userId: requesterId, packageId: pkg.id },
        promotionChargeTxId: transactionId, promotionRequestedBy: requesterId,
        ...(decision === "approve" ? {
          promoted: true, promotionStatus: "promoted", promotionStartsAt: start, promotionEndsAt: end,
          promotionApprovedBy: caller.uid, promotionApprovedAt: serverTimestamp(), appliedPromotionPackage: pkg,
        } : {}),
        updatedBy: caller.uid, updatedAt: serverTimestamp(),
      });
    }
    return { status: decision === "submit" ? "charged" : "approved", tenantId, requesterId, resourceName: str(row.name), transactionId };
  });
};

export const submitMemberBotHero: FnHandler = async (data, caller) => {
  const tenantId = str(data.tenantId);
  const membership = await member(caller.uid, tenantId);
  if (membership.userType !== "professional") throw new FnError("permission-denied", "A professional studio membership is required.");
  const user = await identity(caller.uid);
  const avatar = str(user.profilePhotoUrl);
  if (!avatar) throw new FnError("failed-precondition", "A profile picture is required.");
  const ref = doc({}, "botHeroRequests", `${tenantId}::${caller.uid}::${operationId(data.operationId)}`);
  return adminDb.runTransaction({}, async (tx) => {
    const prior = await tx.get(ref);
    if (prior.exists()) {
      if (prior.data()?.packageId !== str(data.packageId)) throw new FnError("failed-precondition", "Request operation does not match the saved package.");
      return { requestId: ref.id };
    }
    const pkg = await configuredPackage(tx, tenantId, str(data.packageId), "bot");
    if (!["days", "weeks"].includes(str(pkg.durationUnit))) {
      throw new FnError("failed-precondition", "Bot Hero package duration must use days or weeks.");
    }
    const amount = coins(pkg.credits);
    endDate(new Date(), pkg.durationValue, pkg.durationUnit);
    const transactionId = await debit(tx, caller.uid, tenantId, amount, caller.uid, "bot-hero", ref.id, `Bot Hero package: ${str(pkg.name)}`);
    tx.set(ref, {
      tenantId, professionalId: caller.uid, professionalName: str(user.fullName) || "Professional", professionalAvatar: avatar,
      packageId: pkg.id, packageName: str(pkg.name), durationValue: pkg.durationValue, durationUnit: pkg.durationUnit,
      credits: amount, walletTransactionId: transactionId, status: "pending",
      preferredStartDate: str(data.preferredStartDate), requestedAt: serverTimestamp(), createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    return { requestId: ref.id };
  });
};

export const decideMemberBotHero: FnHandler = async (data, caller) => {
  requireSuperadmin(caller);
  if (!["approve", "deny"].includes(str(data.decision))) throw new FnError("invalid-argument", "A valid decision is required.");
  return adminDb.runTransaction({}, async (tx) => {
    const ref = doc({}, "botHeroRequests", str(data.requestId));
    const snapshot = await tx.get(ref);
    const row = snapshot.data() ?? {};
    if (!snapshot.exists() || row.status !== "pending") throw new FnError("failed-precondition", "Only pending requests can be processed.");
    const tenantId = str(row.tenantId);
    const userId = str(row.professionalId);
    const membership = await member(userId, tenantId);
    if (membership.userType !== "professional") throw new FnError("permission-denied", "The requester must be an active professional in this studio.");
    const amount = coins(row.credits);
    await verifiedDebit(tx, str(row.walletTransactionId), userId, tenantId, amount, "bot-hero", ref.id);
    if (data.decision === "deny") {
      const transactionId = await refund(tx, str(row.walletTransactionId), userId, tenantId, amount, caller.uid, "bot-hero", ref.id, "Bot Hero request denied");
      tx.update(ref, {
        status: "denied", denialReason: str(data.reason).slice(0, 1000), deniedBy: caller.uid, deniedAt: serverTimestamp(),
        refundTransactionId: transactionId, updatedAt: serverTimestamp(),
      });
      return { status: "denied" };
    }
    const startText = str(data.startDate);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startText) || !Number.isFinite(Date.parse(startText)) ||
        new Date(startText).toISOString().slice(0, 10) !== startText) {
      throw new FnError("invalid-argument", "A valid start date is required.");
    }
    const end = endDate(new Date(`${startText}T00:00:00Z`), row.durationValue, row.durationUnit).toISOString().slice(0, 10);
    // Every approval reads and updates the same tenant row, serializing overlap checks.
    const tenantRef = doc({}, "tenants", tenantId);
    if (!(await tx.get(tenantRef)).exists()) throw new FnError("not-found", "Studio not found.");
    const active = await adminDb.getDocs(query(collection({}, "botHeroRequests"),
      where("tenantId", "==", tenantId), where("status", "in", ["approved", "active"])));
    if (active.docs.some((entry) => {
      const other = entry.data();
      return entry.id !== ref.id && startText <= str(other.approvedEndDate) && end >= str(other.approvedStartDate);
    })) throw new FnError("failed-precondition", "Dates conflict with an approved Bot Hero slot.");
    tx.update(tenantRef, { botHeroScheduleUpdatedAt: serverTimestamp() });
    tx.update(ref, {
      status: "approved", approvedStartDate: startText, approvedEndDate: end,
      approvedBy: caller.uid, approvedAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    return { status: "approved", approvedEndDate: end };
  });
};
