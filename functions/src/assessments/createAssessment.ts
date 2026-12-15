import {FieldValue, getFirestore} from "firebase-admin/firestore";
import {HttpsError, onCall} from "firebase-functions/v2/https";
import {writeAuditLog} from "../audit/writeAuditLog";
import {
  assessmentWriteSchema,
  toFirestoreAssessmentData,
  validateAssessmentBusinessRules,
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

export const createAssessment = onCall({region: "asia-south1"}, async (request) => {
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

  const businessIssues = validateAssessmentBusinessRules(parsed.data);
  if (businessIssues.length > 0) {
    throw new HttpsError("invalid-argument", "Assessment validation failed.", {
      issues: businessIssues,
    });
  }

  const db = getFirestore();
  const assessmentRef = parsed.data.id
    ? db.collection("assessments").doc(parsed.data.id)
    : db.collection("assessments").doc();

  const existingSnap = await assessmentRef.get();
  if (existingSnap.exists) {
    throw new HttpsError("already-exists", "Assessment already exists.");
  }

  console.log("[createAssessment] Parsed data received:", {
    categoryId: parsed.data.categoryId,
    categoryName: parsed.data.categoryName,
    subCategoryId: parsed.data.subCategoryId,
    subCategoryName: parsed.data.subCategoryName,
  });

  const payload = toFirestoreAssessmentData(parsed.data);

  console.log("[createAssessment] Payload from toFirestoreAssessmentData:", {
    categoryId: payload.categoryId,
    categoryName: payload.categoryName,
    subCategoryId: payload.subCategoryId,
    subCategoryName: payload.subCategoryName,
  });

  const batch = db.batch();

  batch.set(assessmentRef, {
    ...payload,
    createdBy: request.auth.uid,
    updatedBy: request.auth.uid,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  parsed.data.generatedQuestions.forEach((question, idx) => {
    const questionRef = db.collection("assessmentQuestions").doc();
    batch.set(questionRef, {
      assessmentId: assessmentRef.id,
      tenantId: parsed.data.tenantId,
      questionText: question.questionText,
      questionType: parsed.data.renderStyle,
      renderStyle: parsed.data.renderStyle,
      options: question.options,
      correctAnswers: question.correctAnswers,
      scoringRule: question.scoringRule,
      imageUrl: "",
      imageDescription: question.imageDescription ?? "",
      displayOrder: idx + 1,
      weight: question.weight ?? 1,
      tags: question.tags ?? [],
      isActive: true,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  });

  await batch.commit();

  await writeAuditLog(db, {
    actorId: request.auth.uid,
    actionType: parsed.data.status === "published" ? "assessment.created_and_published" : "assessment.created",
    targetCollection: "assessments",
    targetId: assessmentRef.id,
    tenantId: parsed.data.tenantId,
    metadata: {
      promoted: parsed.data.promoted,
      promotionPackageId: parsed.data.promotionPackageId,
      promotionStatus: parsed.data.promotionStatus,
      visibility: parsed.data.visibility,
      publicationState: parsed.data.publicationState,
      status: parsed.data.status,
      questionCount: parsed.data.generatedQuestions.length,
    },
  });

  return {
    id: assessmentRef.id,
    status: "ok",
  };
});
