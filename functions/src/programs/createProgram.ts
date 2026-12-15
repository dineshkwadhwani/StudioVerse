import {FieldValue, getFirestore} from "firebase-admin/firestore";
import {HttpsError, onCall} from "firebase-functions/v2/https";
import {writeAuditLog} from "../audit/writeAuditLog";
import {
  programWriteSchema,
  toFirestoreProgramData,
  validateProgramBusinessRules,
} from "./programSchemas";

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

async function assertProgramManager(uid: string): Promise<void> {
  const db = getFirestore();
  const userSnap = await db.collection("users").doc(uid).get();

  if (!userSnap.exists) {
    throw new HttpsError("permission-denied", "User profile not found.");
  }

  const data = userSnap.data();
  const role = data?.userType;
  const isAllowedRole = role === "superadmin" || role === "company" || role === "professional";
  if (!isAllowedRole || data?.status !== "active") {
    throw new HttpsError("permission-denied", "Only active superadmins, companies, or professionals can manage Programs.");
  }
}

export const createProgram = onCall({region: "asia-south1"}, async (request) => {
  if (!request.auth?.uid) {
    throw new HttpsError("unauthenticated", "Authentication is required.");
  }

  await assertProgramManager(request.auth.uid);

  const parsed = programWriteSchema.safeParse(request.data);
  if (!parsed.success) {
    const fieldErrors = toFieldErrorsFromZodIssues(parsed.error.issues);
    throw new HttpsError("invalid-argument", "Program validation failed.", {
      fieldErrors,
      issues: parsed.error.issues.map((issue) => issue.message),
    });
  }

  const businessIssues = validateProgramBusinessRules(parsed.data);
  if (businessIssues.length > 0) {
    throw new HttpsError("invalid-argument", "Program validation failed.", {
      issues: businessIssues,
    });
  }

  console.log("[createProgram] Parsed data received:", {
    categoryId: parsed.data.categoryId,
    categoryName: parsed.data.categoryName,
    subCategoryId: parsed.data.subCategoryId,
    subCategoryName: parsed.data.subCategoryName,
  });

  const db = getFirestore();
  const docRef = parsed.data.id
    ? db.collection("programs").doc(parsed.data.id)
    : db.collection("programs").doc();
  const existingSnap = await docRef.get();

  if (existingSnap.exists) {
    throw new HttpsError("already-exists", "Program already exists.");
  }

  const payload = toFirestoreProgramData(parsed.data);
  
  console.log("[createProgram] Payload from toFirestoreProgramData:", {
    categoryId: payload.categoryId,
    categoryName: payload.categoryName,
    subCategoryId: payload.subCategoryId,
    subCategoryName: payload.subCategoryName,
  });

  await docRef.set({
    ...payload,
    createdBy: request.auth.uid,
    updatedBy: request.auth.uid,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  await writeAuditLog(db, {
    actorId: request.auth.uid,
    actionType: parsed.data.status === "published" ? "program.created_and_published" : "program.created",
    targetCollection: "programs",
    targetId: docRef.id,
    tenantId: parsed.data.tenantId,
    metadata: {
      promoted: parsed.data.promoted,
      promotionPackageId: parsed.data.promotionPackageId,
      promotionStatus: parsed.data.promotionStatus,
      visibility: parsed.data.visibility,
      publicationState: parsed.data.publicationState,
      status: parsed.data.status,
    },
  });

  return {
    id: docRef.id,
    status: "ok",
  };
});
