import "server-only";
import { adminDb } from "@/server/db";
import { doc, serverTimestamp, type DocumentData } from "@/lib/db/firestore";
import { FnError, str, type FnHandler } from "@/server/functions/types";
import { EMPTY_DEVELOPMENT_PLAN_SUMMARY } from "@/types/development-plan";
import { addBalance, balance, coins, existingWallet, identity, ledger, member, operationId, tenant } from "./mutations";

async function authorizeSubject(actorId: string, subjectId: string, tenantId: string) {
  const [actor, subject] = await Promise.all([member(actorId, tenantId), member(subjectId, tenantId)]);
  if (subject.userType !== "individual" || (actorId !== subjectId &&
      !(actor.userType === "company" && subject.associatedCompanyId === actorId) &&
      !(actor.userType === "professional" && subject.associatedProfessionalId === actorId))) {
    throw new FnError("permission-denied", "The plan subject must be an associated individual in this studio.");
  }
  return { actor, subject };
}

export const createMemberDevelopmentPlan: FnHandler = async (data, caller) => {
  const tenantId = tenant(data);
  const subjectId = str(data.subjectUserId);
  const [{ actor, subject }, creator, subjectUser] = await Promise.all([
    authorizeSubject(caller.uid, subjectId, tenantId), identity(caller.uid), identity(subjectId),
  ]);
  const planId = operationId(data.planId);
  const name = str(data.planName).slice(0, 200);
  const start = str(data.startDate);
  const end = str(data.endDate);
  if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) ||
      !Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end)) || end < start ||
      !["high", "medium", "low"].includes(str(data.priority))) {
    throw new FnError("invalid-argument", "A plan name, priority and valid date range are required.");
  }
  const aggregateId = `${tenantId}__${subjectId}`;
  return adminDb.runTransaction({}, async (tx) => {
    const configSnapshot = await tx.get(doc({}, "tenants", tenantId));
    const config = configSnapshot.data()?.developmentConfig;
    if (!config?.enabled) throw new FnError("failed-precondition", "Development plans are disabled.");
    const freePlans = coins(config.freePlans ?? 0, true);
    const price = coins(config.costPerPlanCredits ?? 0, true);
    const ref = doc({}, "developmentPlans", aggregateId);
    const snapshot = await tx.get(ref);
    const existing = snapshot.data() ?? {};
    if (snapshot.exists() && (existing.tenantId !== tenantId || existing.subjectUserId !== subjectId)) {
      throw new FnError("failed-precondition", "Development plan bundle does not match this studio and subject.");
    }
    const plans = Array.isArray(existing.plans) ? existing.plans : [];
    if (plans.some((plan) => plan.id === planId)) return { aggregateId, planId, status: "exists" };
    const objectives = Array.isArray(existing.objectives) ? existing.objectives : [];
    if (!objectives.length) throw new FnError("failed-precondition", "Save Development Objectives before creating a plan.");
    const amount = plans.length >= freePlans ? price : 0;
    if (amount > 0) {
      const wallet = await existingWallet(tx, caller.uid, tenantId);
      const available = balance(wallet.data, "availableCoins");
      if (available < amount) throw new FnError("failed-precondition", "Insufficient wallet credits.");
      tx.update(wallet.ref, {
        availableCoins: available - amount, utilizedCoins: addBalance(wallet.data, "utilizedCoins", amount),
        updatedBy: caller.uid, updatedAt: serverTimestamp(),
      });
      ledger(tx, wallet, {
        userId: caller.uid, tenantId, userType: actor.userType, actorId: caller.uid, amount,
        type: "debit", source: "development-plan", reason: `Development plan access: ${name}`,
        extra: { activityId: planId, subjectUserId: subjectId },
      });
    }
    const now = serverTimestamp();
    const plan = {
      id: planId, tenantId, planName: name, priority: data.priority, startDate: start, endDate: end,
      status: "active", objectiveStatus: "set", creatorUserId: caller.uid, creatorName: str(creator.fullName),
      creatorRole: actor.userType, subjectUserId: subjectId, subjectName: str(subjectUser.fullName),
      subjectRole: subject.userType, objectives, items: [], summary: EMPTY_DEVELOPMENT_PLAN_SUMMARY,
      coinsDeducted: amount, createdAt: now, updatedAt: now,
    };
    const nextPlans = [plan, ...plans];
    tx.set(ref, {
      ...existing, tenantId, subjectUserId: subjectId, subjectName: str(subjectUser.fullName), subjectRole: subject.userType,
      creatorUserId: existing.creatorUserId ?? caller.uid, creatorName: existing.creatorName ?? str(creator.fullName),
      creatorRole: existing.creatorRole ?? actor.userType,
      editorUserIds: [...new Set([...(Array.isArray(existing.editorUserIds) ? existing.editorUserIds : []), caller.uid])],
      objectives, objectiveStatus: "set", plans: nextPlans, planIds: nextPlans.map((row) => row.id),
      createdAt: existing.createdAt ?? now, updatedAt: now,
    });
    return { aggregateId, planId, status: "created", coinsDeducted: amount };
  });
};

function summarize(items: DocumentData[]) {
  const completedTasks = items.filter((item) => item.assignmentStatus === "completed").length;
  const today = new Date().toISOString().slice(0, 10);
  return {
    totalTasks: items.length, completedTasks, pendingTasks: items.length - completedTasks,
    overdueTasks: items.filter((item) => item.completeByDate && item.completeByDate < today &&
          !["completed", "cancelled"].includes(item.assignmentStatus)).length,
  };
}

export const updateMemberDevelopmentPlan: FnHandler = async (data, caller) => {
  const action = str(data.action);
  if (!["objectives", "items", "sync"].includes(action)) throw new FnError("invalid-argument", "A valid plan action is required.");
  const aggregateId = str(data.aggregateId) || `${tenant(data)}__${str(data.subjectUserId)}`;
  return adminDb.runTransaction({}, async (tx) => {
    const ref = doc({}, "developmentPlans", aggregateId);
    const snapshot = await tx.get(ref);
    if (!snapshot.exists() && action !== "objectives") {
      if (action === "sync") return { status: "skipped" };
      throw new FnError("not-found", "Development plan bundle not found.");
    }
    const row = snapshot.data() ?? {};
    const tenantId = str(row.tenantId) || tenant(data);
    const subjectId = str(row.subjectUserId) || str(data.subjectUserId);
    if (aggregateId !== `${tenantId}__${subjectId}`) throw new FnError("permission-denied", "Plan studio and subject do not match.");
    if (caller.profile?.tenantId !== tenantId) throw new FnError("permission-denied", "The plan belongs to another selected studio.");
    const { actor, subject } = await authorizeSubject(caller.uid, subjectId, tenantId);
    const existingPlans: DocumentData[] = Array.isArray(row.plans) ? row.plans : [];
    if (action === "objectives") {
      if (!Array.isArray(data.objectives) || data.objectives.length > 200) throw new FnError("invalid-argument", "A valid objectives list is required.");
      const objectives = data.objectives.map((objective: DocumentData) => {
        if (!objective || !str(objective.categoryId) || !str(objective.subCategoryId) ||
                !Number.isInteger(objective.targetLevel) || objective.targetLevel < 1 || objective.targetLevel > 5) {
          throw new FnError("invalid-argument", "Each objective requires a category, subcategory and target level.");
        }
        return {
          categoryId: str(objective.categoryId), categoryName: str(objective.categoryName),
          subCategoryId: str(objective.subCategoryId), subCategoryName: str(objective.subCategoryName),
          topicId: str(objective.topicId) || null, topicName: str(objective.topicName) || null, targetLevel: objective.targetLevel,
        };
      });
      const [creator, subjectUser] = await Promise.all([identity(caller.uid), identity(subjectId)]);
      tx.set(ref, {
        ...row, tenantId, subjectUserId: subjectId, subjectName: str(subjectUser.fullName), subjectRole: subject.userType,
        creatorUserId: row.creatorUserId ?? caller.uid, creatorName: row.creatorName ?? str(creator.fullName),
        creatorRole: row.creatorRole ?? actor.userType, plans: existingPlans, planIds: existingPlans.map((plan) => plan.id),
        editorUserIds: [...new Set([...(Array.isArray(row.editorUserIds) ? row.editorUserIds : []), caller.uid])],
        objectives, objectiveStatus: objectives.length ? "set" : "not_set",
        createdAt: row.createdAt ?? serverTimestamp(), updatedAt: serverTimestamp(),
      });
      return { status: "saved", aggregateId };
    }
    let changed = false;
    const plans: DocumentData[] = [];
    for (const plan of existingPlans) {
      if (action === "items" && plan.id !== str(data.planId)) { plans.push(plan); continue; }
      const inputItems = action === "items" ? data.items : plan.items ?? [];
      if (!Array.isArray(inputItems) || inputItems.length > 500) throw new FnError("invalid-argument", "A valid plan item list is required.");
      const items: DocumentData[] = [];
      for (const item of inputItems) {
        if (!item || typeof item !== "object" || !str(item.activityId) ||
                !["program", "event", "assessment"].includes(str(item.activityType))) {
          throw new FnError("invalid-argument", "Plan items require valid activities.");
        }
        if (action === "sync" && item.assignmentId !== str(data.assignmentId)) { items.push(item); continue; }
        const next = { ...item, assignmentStatus: "" };
        if (str(item.assignmentId)) {
          const assignment = await tx.get(doc({}, "assignments", str(item.assignmentId)));
          const saved = assignment.data() ?? {};
          if (!assignment.exists() || saved.tenantId !== tenantId || saved.assigneeId !== subjectId ||
                  saved.activityId !== item.activityId || saved.activityType !== item.activityType) {
            throw new FnError("permission-denied", "The linked assignment does not match this subject and activity.");
          }
          next.assignmentStatus = saved.status;
        }
        items.push(next);
        changed = true;
      }
      if (action === "items") changed = true;
      plans.push({
        ...plan, items, summary: summarize(items), status: items.length && items.every((item) => item.assignmentStatus === "completed") ? "completed" : "active",
        ...(action === "items" && data.finalize === true ? { finalizedAt: serverTimestamp() } : {}),
        updatedAt: serverTimestamp(),
      });
    }
    if (action === "items" && !changed) throw new FnError("not-found", "Development plan not found.");
    if (changed) tx.update(ref, { plans, updatedAt: serverTimestamp() });
    return { status: changed ? "saved" : "skipped" };
  });
};
