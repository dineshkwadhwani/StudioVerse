import { collection, doc, serverTimestamp } from "@/lib/db/firestore";
import { adminDb } from "@/server/db";
import { FnError, type FnCaller, type FnHandler } from "@/server/functions/types";
import {
  assessmentWriteSchema,
  toFirestoreAssessmentData,
  validateAssessmentBusinessRules,
  type AssessmentWriteInput,
} from "./assessmentSchemas";
import {
  assertContentOwner, assertNewContentPlacement, businessValidationError, nextContentVersion, preserveContentPlacement,
  writeAuditLog, zodValidationError,
} from "./shared";

function assertSuperadmin(caller: FnCaller): void {
  if (!caller.profile) {
    throw new FnError("permission-denied", "Superadmin profile not found.");
  }
  if (caller.profile.userType !== "superadmin" || caller.profile.status !== "active") {
    throw new FnError("permission-denied", "Only active superadmins can manage Assessments.");
  }
}

function assertImmutableFields(existing: Record<string, unknown>, incoming: AssessmentWriteInput): void {
  const existingTenantId = typeof existing.tenantId === "string" ? existing.tenantId : null;
  if (existingTenantId && existingTenantId !== incoming.tenantId) {
    throw new FnError("failed-precondition", "tenantId cannot be changed after creation.");
  }

  const existingOwnershipScope = typeof existing.ownershipScope === "string" ? existing.ownershipScope : null;
  if (existingOwnershipScope && existingOwnershipScope !== incoming.ownershipScope) {
    throw new FnError("failed-precondition", "ownershipScope cannot be changed after creation.");
  }

  const existingOwnerEntityId = typeof existing.ownerEntityId === "string" ? existing.ownerEntityId : "";
  if (existingOwnerEntityId !== incoming.ownerEntityId.trim()) {
    throw new FnError("failed-precondition", "ownerEntityId cannot be changed after creation.");
  }
}

function parseAssessment(data: Record<string, unknown>): AssessmentWriteInput {
  const parsed = assessmentWriteSchema.safeParse(data);
  if (!parsed.success) throw zodValidationError("Assessment", parsed.error.issues);
  return parsed.data;
}

function buildQuestion(
  input: AssessmentWriteInput,
  assessmentId: string,
  question: AssessmentWriteInput["generatedQuestions"][number],
  displayOrder: number,
): Record<string, unknown> {
  return {
    assessmentId,
    tenantId: input.tenantId,
    questionText: question.questionText,
    questionType: input.renderStyle,
    renderStyle: input.renderStyle,
    options: question.options,
    correctAnswers: question.correctAnswers,
    scoringRule: question.scoringRule,
    imageUrl: "",
    imageDescription: question.imageDescription ?? "",
    displayOrder,
    weight: question.weight ?? 1,
    tags: question.tags ?? [],
    isActive: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

export const createAssessment: FnHandler = async (data, caller) => {
  assertSuperadmin(caller);
  const input = parseAssessment(data);
  assertNewContentPlacement(caller, input);

  const businessIssues = validateAssessmentBusinessRules(input);
  if (input.generatedQuestions.length === 0) businessIssues.push("At least one question is required.");
  if (businessIssues.length > 0) throw businessValidationError("Assessment", businessIssues);

  const ref = doc({}, "assessments", input.id || undefined);
  await adminDb.runTransaction({}, async (tx) => {
    if ((await tx.get(ref)).exists()) throw new FnError("already-exists", "Assessment already exists.");
    tx.set(ref, {
      ...toFirestoreAssessmentData(input),
      createdBy: caller.uid,
      updatedBy: caller.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    input.generatedQuestions.forEach((question, idx) => {
      tx.set(doc(collection({}, "assessmentQuestions")), buildQuestion(input, ref.id, question, idx + 1));
    });
  });

  await writeAuditLog({
    actorId: caller.uid,
    actionType: input.status === "published" ? "assessment.created_and_published" : "assessment.created",
    targetCollection: "assessments",
    targetId: ref.id,
    tenantId: input.tenantId,
    metadata: {
      promoted: input.promoted,
      promotionPackageId: input.promotionPackageId,
      promotionStatus: input.promotionStatus,
      visibility: input.visibility,
      publicationState: input.publicationState,
      status: input.status,
      questionCount: input.generatedQuestions.length,
    },
  });

  return { id: ref.id, status: "ok" };
};

export const updateAssessment: FnHandler = async (data, caller) => {
  assertSuperadmin(caller);
  const input = parseAssessment(data);

  if (!input.id) {
    throw new FnError("invalid-argument", "Assessment id is required for updates.");
  }

  const businessIssues = validateAssessmentBusinessRules(input);
  if (businessIssues.length > 0) throw businessValidationError("Assessment", businessIssues);

  const ref = doc({}, "assessments", input.id);
  await adminDb.runTransaction({}, async (tx) => {
    const existingSnap = await tx.get(ref);
    if (!existingSnap.exists()) throw new FnError("not-found", "Assessment not found.");
    const existing = existingSnap.data() ?? {};
    assertContentOwner(caller, existing, input.tenantId);
    assertImmutableFields(existing, input);
    const payload = preserveContentPlacement(caller, existing, input, toFirestoreAssessmentData(input), {
      allowCreditsChange: true,
    });
    if (input.promotionStatus === "requested") {
      const currentStatus = existing.promotionStatus ?? "none";
      if (currentStatus === "none") {
        if (existing.promoted || existing.promotionPackageId || existing.promotionCharge || existing.promotionChargeTxId) {
          throw new FnError("failed-precondition", "Existing promotion placement must be resolved first.");
        }
        payload.promoted = false;
        payload.promotionStatus = "requested";
        payload.promotionPackageId = input.promotionPackageId;
      } else if (existing.promotionPackageId !== input.promotionPackageId) {
        throw new FnError("failed-precondition", "Existing promotion placement must be resolved first.");
      }
    }
    if (input.listingStatus === "requested") {
      const currentStatus = existing.listingStatus ?? "none";
      if (currentStatus === "none" || currentStatus === "rejected") {
        if (existing.listingChargeTxId) {
          throw new FnError("failed-precondition", "Existing listing placement must be resolved first.");
        }
        payload.listingStatus = "requested";
        payload.listingPackageId = input.listingPackageId;
        payload.status = "draft";
        payload.publicationState = "pending_publication_review";
        payload.publishedAt = null;
      } else if (existing.listingPackageId !== input.listingPackageId) {
        throw new FnError("failed-precondition", "Existing listing placement must be resolved first.");
      }
    }
    const effective = { ...input, status: payload.status ?? existing.status, publicationState: payload.publicationState ?? existing.publicationState } as AssessmentWriteInput;
    const effectiveIssues = validateAssessmentBusinessRules(effective);
    if (effectiveIssues.length > 0) throw businessValidationError("Assessment", effectiveIssues);
    tx.set(ref, { ...payload, updatedBy: caller.uid, updatedAt: nextContentVersion(existing.updatedAt) }, { merge: true });
    input.generatedQuestions.forEach((question, idx) => {
      tx.set(
        doc(collection({}, "assessmentQuestions")),
        buildQuestion(input, input.id as string, question, input.existingQuestionCount + idx + 1),
      );
    });
  });

  await writeAuditLog({
    actorId: caller.uid,
    actionType: "assessment.updated",
    targetCollection: "assessments",
    targetId: input.id,
    tenantId: input.tenantId,
    metadata: {
      visibility: input.visibility,
      appendedQuestionCount: input.generatedQuestions.length,
    },
  });

  return { id: input.id, status: "ok" };
};
