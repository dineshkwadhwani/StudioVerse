import {FieldValue, getFirestore} from "firebase-admin/firestore";
import {HttpsError, onCall} from "firebase-functions/v2/https";
import {writeAuditLog} from "../audit/writeAuditLog";
import {
  assessmentWriteSchema,
  toFirestoreAssessmentData,
  validateAssessmentBusinessRules,
  type AssessmentWriteInput,
} from "./assessmentSchemas";

function toFieldErrorsFromZodIssues(issues: Array<{path: Array<PropertyKey>; message: string}>): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of issues) {
    const field = issue.path[0];
    if (typeof field === "string" && !fieldErrors[field]) {
      fieldErrors[field] = issue.message;
    }
  }
  return fieldErrors;
}

async function assertSuperadmin(uid: string): Promise<void> {
  const db = getFirestore();
  const userSnap = await db.collection("users").doc(uid).get();

  if (!userSnap.exists) {
    throw new HttpsError("permission-denied", "Superadmin profile not found.");
  }

  const data = userSnap.data();
  if (data?.userType !== "superadmin" || data?.status !== "active") {
    throw new HttpsError("permission-denied", "Only active superadmins can manage Assessments.");
  }
}

function assertImmutableFields(existing: Record<string, unknown>, incoming: AssessmentWriteInput): void {
  const existingTenantId = typeof existing.tenantId === "string" ? existing.tenantId : null;
  if (existingTenantId && existingTenantId !== incoming.tenantId) {
    throw new HttpsError("failed-precondition", "tenantId cannot be changed after creation.");
  }

  const existingOwnershipScope = typeof existing.ownershipScope === "string" ? existing.ownershipScope : null;
  if (existingOwnershipScope && existingOwnershipScope !== incoming.ownershipScope) {
    throw new HttpsError("failed-precondition", "ownershipScope cannot be changed after creation.");
  }

  const existingOwnerEntityId = typeof existing.ownerEntityId === "string" ? existing.ownerEntityId : "";
  if (existingOwnerEntityId !== incoming.ownerEntityId.trim()) {
    throw new HttpsError("failed-precondition", "ownerEntityId cannot be changed after creation.");
  }
}

export const updateAssessment = onCall({region: "asia-south1"}, async (request) => {
  if (!request.auth?.uid) {
    throw new HttpsError("unauthenticated", "Authentication is required.");
  }

  await assertSuperadmin(request.auth.uid);

  const parsed = assessmentWriteSchema.safeParse(request.data);
  if (!parsed.success) {
    const fieldErrors = toFieldErrorsFromZodIssues(parsed.error.issues);
    throw new HttpsError("invalid-argument", "Assessment validation failed.", {
      fieldErrors,
      issues: parsed.error.issues.map((issue) => issue.message),
    });
  }

  if (!parsed.data.id) {
    throw new HttpsError("invalid-argument", "Assessment id is required for updates.");
  }

  const businessIssues = validateAssessmentBusinessRules(parsed.data);
  if (businessIssues.length > 0) {
    throw new HttpsError("invalid-argument", "Assessment validation failed.", {
      issues: businessIssues,
    });
  }

  const db = getFirestore();
  const assessmentRef = db.collection("assessments").doc(parsed.data.id);
  const existingSnap = await assessmentRef.get();

  if (!existingSnap.exists) {
    throw new HttpsError("not-found", "Assessment not found.");
  }

  const existing = existingSnap.data() ?? {};
  assertImmutableFields(existing, parsed.data);

  console.log("[updateAssessment] Parsed data received:", {
    categoryId: parsed.data.categoryId,
    categoryName: parsed.data.categoryName,
    subCategoryId: parsed.data.subCategoryId,
    subCategoryName: parsed.data.subCategoryName,
  });

  const payload = toFirestoreAssessmentData(parsed.data);

  console.log("[updateAssessment] Payload from toFirestoreAssessmentData:", {
    categoryId: payload.categoryId,
    categoryName: payload.categoryName,
    subCategoryId: payload.subCategoryId,
    subCategoryName: payload.subCategoryName,
  });

  const batch = db.batch();

  batch.set(assessmentRef, {
    ...payload,
    updatedBy: request.auth.uid,
    updatedAt: FieldValue.serverTimestamp(),
  }, {merge: true});

  parsed.data.generatedQuestions.forEach((question, idx) => {
    const questionRef = db.collection("assessmentQuestions").doc();
    batch.set(questionRef, {
      assessmentId: parsed.data.id,
      tenantId: parsed.data.tenantId,
      questionText: question.questionText,
      questionType: parsed.data.renderStyle,
      renderStyle: parsed.data.renderStyle,
      options: question.options,
      correctAnswers: question.correctAnswers,
      scoringRule: question.scoringRule,
      imageUrl: "",
      imageDescription: question.imageDescription ?? "",
      displayOrder: parsed.data.existingQuestionCount + idx + 1,
      weight: question.weight ?? 1,
      tags: question.tags ?? [],
      isActive: true,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  });

  await batch.commit();

  const auditMetadata: Record<string, unknown> = {
    promoted: parsed.data.promoted,
    promotionPackageId: parsed.data.promotionPackageId,
    promotionStatus: parsed.data.promotionStatus,
    visibility: parsed.data.visibility,
    publicationState: parsed.data.publicationState,
    status: parsed.data.status,
    appendedQuestionCount: parsed.data.generatedQuestions.length,
  };

  if ((existing.promotionPackageId ?? null) !== parsed.data.promotionPackageId) {
    auditMetadata.promotionPackageChanged = {
      from: existing.promotionPackageId ?? null,
      to: parsed.data.promotionPackageId,
    };
  }

  if ((existing.promotionStatus ?? "none") !== parsed.data.promotionStatus) {
    auditMetadata.promotionStatusChanged = {
      from: existing.promotionStatus ?? "none",
      to: parsed.data.promotionStatus,
    };
  }

  await writeAuditLog(db, {
    actorId: request.auth.uid,
    actionType: parsed.data.status === "published" ? "assessment.updated_or_published" : "assessment.updated",
    targetCollection: "assessments",
    targetId: parsed.data.id,
    tenantId: parsed.data.tenantId,
    metadata: auditMetadata,
  });

  return {
    id: parsed.data.id,
    status: "ok",
  };
});
