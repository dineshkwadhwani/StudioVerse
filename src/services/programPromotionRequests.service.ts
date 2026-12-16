import { collection, getDocs } from "@/lib/db/firestore";
import { httpsCallable } from "@/lib/db/functions";
import { db, functions } from "@/services/firebase";
import { listPrograms } from "@/services/programs.service";
import { listEvents } from "@/services/events.service";
import { sendNotificationToUser, sendAdminAlertToMasterSuperadmin } from "@/services/notification.service";
import type { AssessmentRecord } from "@/types/assessment";
import type { EventRecord } from "@/types/event";
import type { ProgramRecord } from "@/types/program";

type PromotionResourceType = "program" | "event" | "assessment";
export type PromotionRequestRecord = {
  id: string; tenantId: string; name: string; shortDescription: string; thumbnailUrl: string | null;
  promotionPackageId: string | null; promotionStatus: "requested" | "promoted" | "none"; resourceType: PromotionResourceType;
};
export async function listProgramPromotionRequests(tenantId?: string): Promise<ProgramRecord[]> {
  return (await listPrograms(tenantId)).filter((row) => row.promotionStatus === "requested").sort((a, b) => a.name.localeCompare(b.name));
}
export async function listEventPromotionRequests(tenantId?: string): Promise<EventRecord[]> {
  return (await listEvents(tenantId)).filter((row) => row.promotionStatus === "requested").sort((a, b) => a.name.localeCompare(b.name));
}
export async function listAssessmentPromotionRequests(tenantId?: string): Promise<AssessmentRecord[]> {
  const snapshot = await getDocs(collection(db, "assessments"));
  return snapshot.docs.map((entry): AssessmentRecord => {
    const row = entry.data();
    return {
      id: entry.id, tenantId: String(row.tenantId ?? ""), tenantIds: row.tenantIds,
      language: row.language ?? "en", name: String(row.name ?? ""), shortDescription: String(row.shortDescription ?? ""),
      longDescription: String(row.longDescription ?? ""), assessmentImageUrl: row.assessmentImageUrl,
      assessmentImagePath: row.assessmentImagePath, assessmentContext: String(row.assessmentContext ?? ""),
      assessmentBenefit: String(row.assessmentBenefit ?? ""), assessmentType: row.assessmentType,
      renderStyle: row.renderStyle, reportStyle: row.reportStyle, creditsRequired: Number(row.creditsRequired ?? 0),
      questionBankCount: Number(row.questionBankCount ?? 0), questionsPerAttempt: Number(row.questionsPerAttempt ?? 0),
      analysisPrompt: String(row.analysisPrompt ?? ""), questionGenerationPrompt: String(row.questionGenerationPrompt ?? ""),
      status: row.status ?? "draft", promoted: Boolean(row.promoted), promotionPackageId: row.promotionPackageId ?? null,
      promotionStatus: row.promotionStatus ?? (row.promoted ? "promoted" : row.promotionPackageId ? "requested" : "none"),
      listingPackageId: row.listingPackageId ?? null, listingStatus: row.listingStatus ?? "none",
      publicationState: row.publicationState ?? "unpublished", visibility: row.visibility === "private" ? "private" : "public",
      ownershipScope: row.ownershipScope ?? "tenant", ownerEntityId: String(row.ownerEntityId ?? ""),
      createdBy: String(row.createdBy ?? ""), updatedBy: String(row.updatedBy ?? ""),
      createdAt: row.createdAt, updatedAt: row.updatedAt, publishedAt: row.publishedAt ?? null,
    };
  }).filter((row) => row.promotionStatus === "requested" && (!tenantId || row.tenantId === tenantId))
    .sort((a, b) => a.name.localeCompare(b.name));
}
export async function listPromotionRequests(tenantId?: string): Promise<PromotionRequestRecord[]> {
  const [programs, events, assessments] = await Promise.all([
    listProgramPromotionRequests(tenantId), listEventPromotionRequests(tenantId), listAssessmentPromotionRequests(tenantId),
  ]);
  return [
    ...programs.map((row) => ({ ...row, resourceType: "program" as const })),
    ...events.map((row) => ({ ...row, resourceType: "event" as const })),
    ...assessments.map((row) => ({ ...row, thumbnailUrl: row.assessmentImageUrl ?? null, resourceType: "assessment" as const })),
  ].sort((a, b) => a.name.localeCompare(b.name));
}
async function manage(args: {
  resourceType: PromotionResourceType; resourceId: string; operatorId: string; promotionStartsAt?: Date;
}, decision: "submit" | "approve" | "deny"): Promise<void> {
  const { data } = await httpsCallable<object, { tenantId: string; requesterId: string; resourceName: string }>(
    functions, "manageResourcePlacement",
  )({
    mode: "promotion", decision, resourceType: args.resourceType, resourceId: args.resourceId,
    ...(args.promotionStartsAt ? { startsAt: args.promotionStartsAt.toISOString() } : {}),
  });
  try {
    await sendNotificationToUser({
      tenantId: data.tenantId, userId: data.requesterId,
      notificationType: decision === "submit" ? "promotionRequested" : decision === "approve" ? "promotionApproved" : "promotionDenied",
      templateVariables: { resourceType: args.resourceType, resourceName: data.resourceName, reason: "Promotion request denied" },
      metadata: { resourceId: args.resourceId, resourceType: args.resourceType },
    });
    if (decision === "submit") await sendAdminAlertToMasterSuperadmin({
      tenantId: data.tenantId, notificationType: "adminPromotionAlert",
      templateVariables: { resourceType: args.resourceType, resourceName: data.resourceName, requesterName: "User" },
      metadata: { resourceId: args.resourceId, resourceType: args.resourceType },
    });
  } catch { /* Notification delivery must not change a committed decision. */ }
}
export async function chargePromotionRequestOnSubmission(args: { resourceType: PromotionResourceType; resourceId: string; operatorId: string }): Promise<void> {
  await manage(args, "submit");
}
type Approval = { operatorId: string; promotionStartsAt?: Date };
export async function approveProgramPromotionRequest(args: Approval & { programId: string }): Promise<void> {
  await manage({ ...args, resourceType: "program", resourceId: args.programId }, "approve");
}
export async function approveEventPromotionRequest(args: Approval & { eventId: string }): Promise<void> {
  await manage({ ...args, resourceType: "event", resourceId: args.eventId }, "approve");
}
export async function approveAssessmentPromotionRequest(args: Approval & { assessmentId: string }): Promise<void> {
  await manage({ ...args, resourceType: "assessment", resourceId: args.assessmentId }, "approve");
}
export async function denyProgramPromotionRequest(args: { programId: string; operatorId: string }): Promise<void> {
  await manage({ ...args, resourceType: "program", resourceId: args.programId }, "deny");
}
export async function denyEventPromotionRequest(args: { eventId: string; operatorId: string }): Promise<void> {
  await manage({ ...args, resourceType: "event", resourceId: args.eventId }, "deny");
}
export async function denyAssessmentPromotionRequest(args: { assessmentId: string; operatorId: string }): Promise<void> {
  await manage({ ...args, resourceType: "assessment", resourceId: args.assessmentId }, "deny");
}
