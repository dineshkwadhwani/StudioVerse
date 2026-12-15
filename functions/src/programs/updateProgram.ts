import {FieldValue, getFirestore} from "firebase-admin/firestore";
import {HttpsError, onCall} from "firebase-functions/v2/https";
import {writeAuditLog} from "../audit/writeAuditLog";
import {
  programWriteSchema,
  toFirestoreProgramData,
  validateProgramBusinessRules,
  type ProgramWriteInput,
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

function assertImmutableFields(existing: Record<string, unknown>, incoming: ProgramWriteInput): void {
  if (existing.tenantId !== incoming.tenantId) {
    throw new HttpsError("failed-precondition", "tenantId cannot be changed after creation.");
  }
  if (existing.ownershipScope !== incoming.ownershipScope) {
    throw new HttpsError("failed-precondition", "ownershipScope cannot be changed after creation.");
  }
  if ((existing.ownerEntityId ?? null) !== incoming.ownerEntityId) {
    throw new HttpsError("failed-precondition", "ownerEntityId cannot be changed after creation.");
  }
}

export const updateProgram = onCall({region: "asia-south1"}, async (request) => {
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

  if (!parsed.data.id) {
    throw new HttpsError("invalid-argument", "Program id is required for updates.");
  }

  const businessIssues = validateProgramBusinessRules(parsed.data);
  if (businessIssues.length > 0) {
    throw new HttpsError("invalid-argument", "Program validation failed.", {
      issues: businessIssues,
    });
  }

  const db = getFirestore();
  const docRef = db.collection("programs").doc(parsed.data.id);
  const existingSnap = await docRef.get();

  if (!existingSnap.exists) {
    throw new HttpsError("not-found", "Program not found.");
  }

  const existing = existingSnap.data() ?? {};
  assertImmutableFields(existing, parsed.data);

  console.log("[updateProgram] Parsed data received:", {
    categoryId: parsed.data.categoryId,
    categoryName: parsed.data.categoryName,
    subCategoryId: parsed.data.subCategoryId,
    subCategoryName: parsed.data.subCategoryName,
  });

  const payload = toFirestoreProgramData(parsed.data);

  console.log("[updateProgram] Payload from toFirestoreProgramData:", {
    categoryId: payload.categoryId,
    categoryName: payload.categoryName,
    subCategoryId: payload.subCategoryId,
    subCategoryName: payload.subCategoryName,
  });

  await docRef.set({
    ...payload,
    updatedBy: request.auth.uid,
    updatedAt: FieldValue.serverTimestamp(),
  }, {merge: true});

  const auditMetadata: Record<string, unknown> = {
    promoted: parsed.data.promoted,
    promotionPackageId: parsed.data.promotionPackageId,
    promotionStatus: parsed.data.promotionStatus,
    visibility: parsed.data.visibility,
    publicationState: parsed.data.publicationState,
    status: parsed.data.status,
  };

  if (existing.promoted !== parsed.data.promoted) {
    auditMetadata.promotedChanged = {
      from: existing.promoted ?? false,
      to: parsed.data.promoted,
    };
  }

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
    actionType: parsed.data.status === "published" ? "program.updated_or_published" : "program.updated",
    targetCollection: "programs",
    targetId: parsed.data.id,
    tenantId: parsed.data.tenantId,
    metadata: auditMetadata,
  });

  return {
    id: parsed.data.id,
    status: "ok",
  };
});
