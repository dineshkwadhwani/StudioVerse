import { doc, serverTimestamp } from "@/lib/db/firestore";
import { adminDb } from "@/server/db";
import { FnError, type FnHandler } from "@/server/functions/types";
import {
  programWriteSchema,
  toFirestoreProgramData,
  validateProgramBusinessRules,
  type ProgramWriteInput,
} from "./programSchemas";
import {
  assertContentManager,
  assertContentOwner,
  assertNewContentPlacement,
  businessValidationError,
  nextContentVersion,
  preserveContentPlacement,
  scopeCreatorInput,
  writeAuditLog,
  zodValidationError,
} from "./shared";

function assertImmutableFields(existing: Record<string, unknown>, incoming: ProgramWriteInput): void {
  if (existing.tenantId !== incoming.tenantId) {
    throw new FnError("failed-precondition", "tenantId cannot be changed after creation.");
  }
  if (existing.ownershipScope !== incoming.ownershipScope) {
    throw new FnError("failed-precondition", "ownershipScope cannot be changed after creation.");
  }
  if ((existing.ownerEntityId ?? null) !== incoming.ownerEntityId) {
    throw new FnError("failed-precondition", "ownerEntityId cannot be changed after creation.");
  }
}

function parseProgram(data: Record<string, unknown>): ProgramWriteInput {
  const parsed = programWriteSchema.safeParse(data);
  if (!parsed.success) throw zodValidationError("Program", parsed.error.issues);
  return parsed.data;
}

export const createProgram: FnHandler = async (data, caller) => {
  assertContentManager(caller, "Programs");
  const input = scopeCreatorInput(caller, parseProgram(data));
  assertNewContentPlacement(caller, input);

  const businessIssues = validateProgramBusinessRules(input);
  if (businessIssues.length > 0) throw businessValidationError("Program", businessIssues);

  const ref = doc({}, "programs", input.id || undefined);
  await adminDb.runTransaction({}, async (tx) => {
    if ((await tx.get(ref)).exists()) {
      throw new FnError("already-exists", "Program already exists.");
    }
    tx.set(ref, {
      ...toFirestoreProgramData(input),
      createdBy: caller.uid,
      updatedBy: caller.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  await writeAuditLog({
    actorId: caller.uid,
    actionType: input.status === "published" ? "program.created_and_published" : "program.created",
    targetCollection: "programs",
    targetId: ref.id,
    tenantId: input.tenantId,
    metadata: {
      promoted: input.promoted,
      promotionPackageId: input.promotionPackageId,
      promotionStatus: input.promotionStatus,
      visibility: input.visibility,
      publicationState: input.publicationState,
      status: input.status,
    },
  });

  return { id: ref.id, status: "ok" };
};

export const updateProgram: FnHandler = async (data, caller) => {
  assertContentManager(caller, "Programs");
  const input = scopeCreatorInput(caller, parseProgram(data));

  if (!input.id) {
    throw new FnError("invalid-argument", "Program id is required for updates.");
  }

  const businessIssues = validateProgramBusinessRules(input);
  if (businessIssues.length > 0) throw businessValidationError("Program", businessIssues);

  const ref = doc({}, "programs", input.id);
  await adminDb.runTransaction({}, async (tx) => {
    const existingSnap = await tx.get(ref);
    if (!existingSnap.exists()) throw new FnError("not-found", "Program not found.");
    const existing = existingSnap.data() ?? {};
    assertContentOwner(caller, existing, input.tenantId);
    assertImmutableFields(existing, input);
    const payload = preserveContentPlacement(caller, existing, input, toFirestoreProgramData(input), {
      allowCreditsChange: true,
    });
    if (existing.status === input.status && existing.publicationState === input.publicationState) {
      delete payload.publishedAt;
      delete payload.archivedAt;
    }
    const effective = { ...input, status: payload.status ?? existing.status, publicationState: payload.publicationState ?? existing.publicationState } as ProgramWriteInput;
    const effectiveIssues = validateProgramBusinessRules(effective);
    if (effectiveIssues.length > 0) throw businessValidationError("Program", effectiveIssues);
    tx.set(ref, { ...payload, updatedBy: caller.uid, updatedAt: nextContentVersion(existing.updatedAt) }, { merge: true });
  });

  await writeAuditLog({
    actorId: caller.uid,
    actionType: "program.updated",
    targetCollection: "programs",
    targetId: input.id,
    tenantId: input.tenantId,
    metadata: {
      visibility: input.visibility,
    },
  });

  return { id: input.id, status: "ok" };
};
