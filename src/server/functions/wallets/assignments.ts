import "server-only";
import { adminDb } from "@/server/db";
import { collection, doc, query, serverTimestamp, where, type DocumentData, type Transaction } from "@/lib/db/firestore";
import { FnError, str, type FnHandler } from "@/server/functions/types";
import { addBalance, balance, coins, existingWallet, identity, ledger, member, operationId, tenant } from "./mutations";

async function activity(tx: Transaction, data: DocumentData, userId: string, tenantId: string) {
  const kind = str(data.activityType);
  const table = ({ program: "programs", event: "events", assessment: "assessments" } as Record<string, string>)[kind];
  if (!table || !str(data.activityId)) throw new FnError("invalid-argument", "A valid activity is required.");
  const snapshot = await tx.get(doc({}, table, str(data.activityId)));
  if (!snapshot.exists()) throw new FnError("not-found", "Activity not found.");
  const row = snapshot.data() ?? {};
  const shared = Array.isArray(row.tenantIds) && row.tenantIds.includes(tenantId);
  if (row.tenantId !== tenantId && !shared) throw new FnError("permission-denied", "Activity is unavailable in this studio.");
  const own = row.ownerEntityId === userId || row.createdBy === userId;
  if (row.status !== "published" && !own) throw new FnError("failed-precondition", "Activity is not published.");
  if ((row.visibility === "private" || row.catalogVisibility === "professional_only") && !own) {
    const membership = await member(userId, tenantId);
    if (row.ownerEntityId !== membership.associatedCompanyId) {
      throw new FnError("permission-denied", "Activity is private.");
    }
  }
  return { row, kind, amount: coins(row.creditsRequired ?? 0, true) };
}

async function assignee(tx: Transaction, data: DocumentData, actorId: string, role: string, tenantId: string) {
  const id = str(data.assigneeId);
  if (id && !id.startsWith("notfound-")) {
    await member(id, tenantId);
    const user = await identity(id);
    return {
      assigneeId: id, assigneeEmail: str(user.email).toLowerCase(), assigneePhone: str(user.phoneE164),
      assigneeFullName: str(user.fullName) || "User",
      assigneeFirstName: str(user.firstName), assigneeLastName: str(user.lastName),
    };
  }
  if (!["company", "professional"].includes(role)) throw new FnError("permission-denied", "Only a company or professional can invite an assignee.");
  const email = str(data.assigneeEmail).toLowerCase();
  const name = str(data.assigneeFullName);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !name) {
    throw new FnError("invalid-argument", "A valid assignee name and email are required.");
  }
  const pending = await adminDb.getDocs(query(collection({}, "invitations"),
    where("tenantId", "==", tenantId), where("email", "==", email), where("status", "==", "pending")));
  if (!pending.docs.length) {
    const invitation = doc(collection({}, "invitations"));
    tx.set(invitation, {
      tenantId, email, fullName: name, phoneE164: str(data.assigneePhone), userType: "individual", status: "pending",
      associatedCompanyId: role === "company" ? actorId : null,
      associatedProfessionalId: role === "professional" ? actorId : null,
      createdByUserId: actorId, createdByRole: role, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
  }
  return {
    assigneeId: null, assigneeEmail: email, assigneePhone: str(data.assigneePhone),
    assigneeFullName: name, assigneeFirstName: str(data.assigneeFirstName), assigneeLastName: str(data.assigneeLastName),
  };
}

export const createMemberAssignment: FnHandler = async (data, caller) => {
  const tenantId = tenant(data);
  const actor = await member(caller.uid, tenantId);
  const user = await identity(caller.uid);
  const requestId = operationId(data.operationId);
  const recommended = data.recommendation === true;
  if (actor.userType === "individual" && str(data.assigneeId) !== caller.uid) {
    throw new FnError("permission-denied", "Individuals may assign activities only to themselves.");
  }
  const assignmentRef = doc({}, "assignments", `${tenantId}::${caller.uid}::${requestId}`);
  return adminDb.runTransaction({}, async (tx) => {
    const prior = await tx.get(assignmentRef);
    if (prior.exists()) {
      const row = prior.data() ?? {};
      if (row.activityId !== str(data.activityId) || row.activityType !== str(data.activityType) ||
          row.assigneeId !== (str(data.assigneeId).startsWith("notfound-") ? null : str(data.assigneeId)) ||
          (recommended && row.status !== "recommended")) {
        throw new FnError("failed-precondition", "Assignment operation does not match its saved activity.");
      }
      return { success: true, assignmentId: assignmentRef.id, message: "Assignment already created." };
    }
    const resource = await activity(tx, data, caller.uid, tenantId);
    const target = await assignee(tx, data, caller.uid, actor.userType, tenantId);
    const amount = recommended ? 0 : resource.amount;
    if (amount > 0) {
      const wallet = await existingWallet(tx, caller.uid, tenantId);
      const available = balance(wallet.data, "availableCoins");
      if (available < amount) throw new FnError("failed-precondition", "Insufficient wallet credits.");
      tx.update(wallet.ref, {
        availableCoins: available - amount, utilizedCoins: addBalance(wallet.data, "utilizedCoins", amount),
        updatedBy: caller.uid, updatedAt: serverTimestamp(),
      });
      ledger(tx, wallet, {
        userId: caller.uid, tenantId, userType: actor.userType, actorId: caller.uid,
        amount, type: "debit", source: "assignment", reason: `Assignment: ${str(resource.row.name)}`,
        extra: { assignmentId: assignmentRef.id, activityType: resource.kind, activityId: str(data.activityId) },
      });
    }
    tx.set(assignmentRef, {
      tenantId, activityType: resource.kind, activityId: str(data.activityId), activityTitle: str(resource.row.name),
      creditsRequired: resource.amount, cost: Number(resource.row.cost ?? 0),
      assignerId: caller.uid, assignerName: str(user.fullName) || "User", ...target,
      status: recommended ? "recommended" : "assigned", coinsDeducted: amount,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    return { success: true, assignmentId: assignmentRef.id, message: `Assignment created successfully. ${amount} coins deducted from wallet.` };
  });
};

export const createMemberCohortAssignment: FnHandler = async (data, caller) => {
  const tenantId = tenant(data);
  const actor = await member(caller.uid, tenantId);
  if (!["company", "professional"].includes(actor.userType)) throw new FnError("permission-denied", "A company or professional membership is required.");
  const user = await identity(caller.uid);
  const requestId = operationId(data.operationId);
  const cohortId = str(data.cohortId);
  const batchRef = doc({}, "cohortAssignments", `${tenantId}::${caller.uid}::${requestId}`);
  return adminDb.runTransaction({}, async (tx) => {
    const cohort = await tx.get(doc({}, "cohorts", cohortId));
    const row = cohort.data() ?? {};
    if (!cohort.exists() || row.tenantId !== tenantId || row.status !== "active" ||
      (actor.userType === "company" ? row.companyId !== caller.uid : row.professionalId !== caller.uid)) {
      throw new FnError("permission-denied", "An active cohort associated with your membership is required.");
    }
    const prior = await tx.get(batchRef);
    if (prior.exists()) {
      const saved = prior.data() ?? {};
      if (saved.cohortId !== cohortId || saved.activityId !== str(data.activityId) || saved.activityType !== str(data.activityType)) {
        throw new FnError("failed-precondition", "Cohort operation does not match the saved assignment.");
      }
      return { success: true, cohortAssignmentId: batchRef.id, assignmentCount: saved.memberCount, message: "Cohort assignment already created." };
    }
    const resource = await activity(tx, data, caller.uid, tenantId);
    const members = await adminDb.getDocs(query(collection({}, "cohortMembers"), where("cohortId", "==", cohortId)));
    const memberIds = [...new Set(members.docs.map((entry) => str(entry.data().individualUserId)).filter(Boolean))];
    if (memberIds.length < 2 || memberIds.length > 200) throw new FnError("failed-precondition", "Cohorts require between 2 and 200 active individuals.");
    const claimedIds: string[] = [];
    for (const id of memberIds) {
      const invitation = await tx.get(doc({}, "invitations", id));
      if (invitation.exists() && invitation.data()?.tenantId === tenantId && invitation.data()?.status === "pending") continue;
      claimedIds.push(id);
    }
    if (claimedIds.length < 2) throw new FnError("failed-precondition", "A cohort must have at least two claimed individual memberships.");
    const targets = await Promise.all(claimedIds.map(async (id) => {
      const membership = await member(id, tenantId);
      if (membership.userType !== "individual") throw new FnError("failed-precondition", "Cohort participants must be active individual members.");
      return { id, user: await identity(id) };
    }));
    const total = coins(resource.amount * targets.length, true);
    if (total > 0) {
      const wallet = await existingWallet(tx, caller.uid, tenantId);
      const available = balance(wallet.data, "availableCoins");
      if (available < total) throw new FnError("failed-precondition", "Insufficient wallet credits for this cohort.");
      tx.update(wallet.ref, {
        availableCoins: available - total, utilizedCoins: addBalance(wallet.data, "utilizedCoins", total),
        updatedBy: caller.uid, updatedAt: serverTimestamp(),
      });
      ledger(tx, wallet, {
        userId: caller.uid, tenantId, userType: actor.userType, actorId: caller.uid,
        amount: total, type: "debit", source: "assignment", reason: `Cohort Assignment: ${str(row.name)}`,
        extra: { cohortId, cohortAssignmentId: batchRef.id, activityType: resource.kind, activityId: str(data.activityId) },
      });
    }
    for (const target of targets) {
      tx.set(doc({}, "assignments", `${batchRef.id}::${target.id}`), {
        tenantId, cohortId, cohortName: str(row.name), cohortAssignmentId: batchRef.id,
        activityType: resource.kind, activityId: str(data.activityId), activityTitle: str(resource.row.name),
        creditsRequired: resource.amount, cost: Number(resource.row.cost ?? 0),
        assignerId: caller.uid, assignerName: str(user.fullName),
        assigneeId: target.id, assigneeEmail: str(target.user.email), assigneePhone: str(target.user.phoneE164),
        assigneeFullName: str(target.user.fullName), assigneeFirstName: str(target.user.firstName), assigneeLastName: str(target.user.lastName),
        status: "assigned", coinsDeducted: resource.amount, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
    }
    tx.set(batchRef, {
      tenantId, cohortId, cohortName: str(row.name), activityType: resource.kind, activityId: str(data.activityId),
      activityTitle: str(resource.row.name), perMemberCredits: resource.amount, memberCount: targets.length,
      totalCoinsDeducted: total, assignerId: caller.uid, assignerName: str(user.fullName), createdAt: serverTimestamp(),
    });
    return { success: true, assignmentCount: targets.length, cohortAssignmentId: batchRef.id, message: `${targets.length} assignments created. ${total} coins deducted.` };
  });
};
