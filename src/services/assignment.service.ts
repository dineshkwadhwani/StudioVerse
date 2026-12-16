import { collection, doc, getDoc, getDocs, query, where, serverTimestamp, updateDoc } from "@/lib/db/firestore";
import { httpsCallable } from "@/lib/db/functions";
import { db, functions } from "@/services/firebase";
import { auth } from "@/lib/auth/client";
import { resolveUserNotificationRecipient, sendNotificationEmail } from "@/services/notification.service";
import { syncDevelopmentPlanItemAssignmentStatus } from "@/services/development-plans.service";
import { getCohortAssignmentPayload } from "@/services/cohorts.service";
import { requestUserDirectory } from "@/services/user-directory.service";
import type { AssignmentRecord, AssignmentStatus, UserSearchResult, ActivityType } from "@/types/assignment";
import type { CohortCreatorRole } from "@/types/cohort";

type AssignmentInput = {
  tenantId: string; activityType: ActivityType; activityId: string; activityTitle: string;
  creditsRequired: number; cost?: number; assigneeId: string; assigneePhone: string; assigneeEmail: string;
  assigneeFirstName: string; assigneeLastName: string; assigneeFullName: string;
  assignerId: string; assignerName: string; assignerLookupIds?: string[]; status?: AssignmentStatus;
};
type AssignmentResult = { success: boolean; message: string; assignmentId?: string };
const text = (value: unknown) => String(value ?? "").trim();
const timestamp = (value: AssignmentRecord["createdAt"]) => value?.toMillis?.() ?? 0;
const records = (docs: Array<{ id: string; data(): unknown }>): AssignmentRecord[] =>
  docs.map((row) => ({ id: row.id, ...row.data() as Omit<AssignmentRecord, "id"> }));

async function notifyAssignment(args: {
  tenantId: string; email: string; name: string; assignerName: string;
  activityType: ActivityType; activityTitle: string; assignmentId?: string;
}) {
  if (!args.email.trim()) return;
  try {
    await sendNotificationEmail({
      tenantId: args.tenantId, notificationType: "assignmentCreated",
      recipientEmail: args.email.trim().toLowerCase(), recipientName: args.name || "User",
      templateVariables: { recipientName: args.name, assignerName: args.assignerName, activityType: args.activityType, activityTitle: args.activityTitle },
      metadata: { assignmentId: args.assignmentId ?? "", activityType: args.activityType },
    });
  } catch { /* Notification delivery must not change a committed assignment. */ }
}

export async function searchUsersByPhoneOrEmail(searchTerm: string, tenantId: string): Promise<UserSearchResult[]> {
  if (!searchTerm.trim() || !tenantId.trim()) return [];
  return requestUserDirectory<UserSearchResult>({
    mode: "assignment-contact", tenantId, queryString: searchTerm,
  });
}

export async function createAssignment(args: AssignmentInput): Promise<AssignmentResult> {
  const result = await httpsCallable<object, AssignmentResult>(functions, "createMemberAssignment")({
    ...args, operationId: crypto.randomUUID(),
  });
  if (!result.data?.success) throw new Error(result.data?.message || "Assignment creation failed.");
  await notifyAssignment({
    tenantId: args.tenantId, email: args.assigneeEmail, name: args.assigneeFullName,
    assignerName: args.assignerName, activityType: args.activityType, activityTitle: args.activityTitle,
    assignmentId: result.data.assignmentId,
  });
  return result.data;
}

export async function createRecommendation(args: AssignmentInput): Promise<AssignmentResult> {
  const result = await httpsCallable<object, AssignmentResult>(functions, "createMemberAssignment")({
    ...args, recommendation: true, operationId: crypto.randomUUID(),
  });
  if (!result.data?.success) throw new Error(result.data?.message || "Recommendation creation failed.");
  return result.data;
}

export async function createCohortAssignment(args: {
  tenantId: string; cohortId: string; assignerRole: CohortCreatorRole; activityType: ActivityType; activityId: string;
  activityTitle: string; creditsRequired: number; cost?: number; assignerId: string; assignerName: string;
  assignerLookupIds?: string[]; status?: AssignmentStatus;
}): Promise<{ success: boolean; message: string; assignmentCount?: number; cohortAssignmentId?: string }> {
  const result = await httpsCallable<object, { success: boolean; message: string; assignmentCount?: number; cohortAssignmentId?: string }>(
    functions, "createMemberCohortAssignment",
  )({ ...args, operationId: crypto.randomUUID() });
  if (!result.data?.success) throw new Error(result.data?.message || "Cohort assignment failed.");
  try {
    const payload = await getCohortAssignmentPayload({
      tenantId: args.tenantId, cohortId: args.cohortId, role: args.assignerRole, actorUserId: args.assignerId,
    });
    await Promise.all(payload.members.map((member) => notifyAssignment({
      tenantId: args.tenantId, email: member.email, name: member.fullName, assignerName: args.assignerName,
      activityType: args.activityType, activityTitle: args.activityTitle, assignmentId: result.data.cohortAssignmentId,
    })));
  } catch { /* Notification lookup must not change a committed cohort assignment. */ }
  return result.data;
}

export async function updateAssignmentStatus(args: { assignmentId: string; status: AssignmentStatus }): Promise<void> {
  const reference = doc(db, "assignments", args.assignmentId);
  await updateDoc(reference, { status: args.status, updatedAt: serverTimestamp() });
  const snapshot = await getDoc(reference);
  if (!snapshot.exists()) return;
  const row = snapshot.data();
  await syncDevelopmentPlanItemAssignmentStatus({
    tenantId: text(row.tenantId), subjectUserId: text(row.assigneeId),
    assignmentId: args.assignmentId, assignmentStatus: args.status,
  });
  if (args.status !== "completed" || !text(row.assigneeEmail)) return;
  try {
    await sendNotificationEmail({
      tenantId: text(row.tenantId), notificationType: "assignmentCompleted",
      recipientEmail: text(row.assigneeEmail), recipientName: text(row.assigneeFullName) || "User",
      templateVariables: {
        recipientName: text(row.assigneeFullName), assignerName: text(row.assignerName),
        activityType: text(row.activityType), activityTitle: text(row.activityTitle),
      }, metadata: { assignmentId: args.assignmentId, status: args.status },
    });
  } catch { /* Notification delivery must not change assignment completion. */ }
}

export async function sendAssessmentReminder(args: { assignmentId: string }): Promise<void> {
  const snapshot = await getDoc(doc(db, "assignments", args.assignmentId));
  if (!snapshot.exists()) throw new Error("Assignment not found.");
  const row = snapshot.data();
  const tenantId = text(row.tenantId);
  if (!tenantId || row.activityType !== "assessment") throw new Error("A studio assessment assignment is required.");
  if (!["assigned", "registered"].includes(row.status)) throw new Error("Reminder is only available before the assessment is started.");
  const recipient = await resolveUserNotificationRecipient({ userId: text(row.assigneeId), tenantId });
  const email = text(row.assigneeEmail) || recipient?.email;
  if (!email) throw new Error("Assignee email is missing for this assessment.");
  const name = text(row.assigneeFullName) || recipient?.name || "User";
  await sendNotificationEmail({
    tenantId, notificationType: "assignmentAssessmentReminder", recipientEmail: email, recipientName: name,
    templateVariables: { recipientName: name, assignerName: text(row.assignerName), activityType: "assessment", activityTitle: text(row.activityTitle) },
    metadata: { assignmentId: args.assignmentId, status: row.status, activityType: "assessment" },
  });
}

export async function getAssignmentById(assignmentId: string): Promise<AssignmentRecord | null> {
  const snapshot = await getDoc(doc(db, "assignments", assignmentId));
  return snapshot.exists() ? { id: snapshot.id, ...snapshot.data() as Omit<AssignmentRecord, "id"> } : null;
}
export async function getAssignmentsByAssignee(assigneeId: string, tenantId: string): Promise<AssignmentRecord[]> {
  const snapshot = await getDocs(query(collection(db, "assignments"),
    where("assigneeId", "==", assigneeId), where("tenantId", "==", tenantId), where("status", "==", "assigned")));
  return records(snapshot.docs);
}
export async function getAssignmentsForAssigneeContext(args: {
  tenantId: string; assigneeIds: string[]; assigneePhone?: string; assigneeEmail?: string;
}): Promise<AssignmentRecord[]> {
  if (!args.tenantId.trim()) throw new Error("A studio is required to load assignments.");
  const selectors: [string, string][] = [...new Set(args.assigneeIds.map(text).filter(Boolean))].map((id) => ["assigneeId", id]);
  if (args.assigneePhone?.trim()) selectors.push(["assigneePhone", args.assigneePhone.trim()]);
  if (args.assigneeEmail?.trim()) selectors.push(["assigneeEmail", args.assigneeEmail.trim().toLowerCase()]);
  const snapshots = await Promise.all(selectors.map(([field, value]) => getDocs(query(collection(db, "assignments"),
    where(field, "==", value), where("tenantId", "==", args.tenantId)))));
  const rows = snapshots.flatMap((snapshot) => records(snapshot.docs)).filter((row) => row.tenantId === args.tenantId);
  return [...new Map(rows.map((row) => [row.id, row])).values()].sort((a, b) => timestamp(b.createdAt) - timestamp(a.createdAt));
}
async function loadAssignmentsForAssigner(args: { tenantId: string | null; assignerIds: string[] }): Promise<AssignmentRecord[]> {
  const snapshots = await Promise.all([...new Set(args.assignerIds.map(text).filter(Boolean))].map((id) =>
    getDocs(query(collection(db, "assignments"), where("assignerId", "==", id),
      ...(args.tenantId ? [where("tenantId", "==", args.tenantId)] : [])))));
  const rows = snapshots.flatMap((snapshot) => records(snapshot.docs)).filter((row) => !args.tenantId || row.tenantId === args.tenantId);
  return [...new Map(rows.map((row) => [row.id, row])).values()].sort((a, b) => timestamp(b.createdAt) - timestamp(a.createdAt));
}
export async function getAssignmentsForAssignerContext(args: { tenantId: string; assignerIds: string[] }): Promise<AssignmentRecord[]> {
  if (!args.tenantId.trim()) throw new Error("A studio is required to load assignments.");
  return loadAssignmentsForAssigner(args);
}
export async function getPlatformAssignmentsForAssigner(): Promise<AssignmentRecord[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("You must be signed in.");
  const snapshot = await getDoc(doc(db, "users", uid));
  if (!snapshot.exists() || snapshot.data().userType !== "superadmin" || snapshot.data().status !== "active") {
    throw new Error("Only an active superadmin can load platform assignments.");
  }
  return loadAssignmentsForAssigner({ tenantId: null, assignerIds: [uid] });
}
