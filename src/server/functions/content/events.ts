import { doc, serverTimestamp } from "@/lib/db/firestore";
import { adminDb } from "@/server/db";
import { FnError, type FnHandler } from "@/server/functions/types";
import {
  eventWriteSchema,
  toFirestoreEventData,
  validateEventBusinessRules,
  type EventWriteInput,
} from "./eventSchemas";
import {
  assertContentManager,
  businessValidationError,
  promotionChanges,
  writeAuditLog,
  zodValidationError,
} from "./shared";

function assertImmutableFields(existing: Record<string, unknown>, incoming: EventWriteInput): void {
  const existingTenantId = typeof existing.tenantId === "string" ? existing.tenantId : null;
  if (existingTenantId && existingTenantId !== incoming.tenantId) {
    throw new FnError("failed-precondition", "tenantId cannot be changed after creation.");
  }

  const existingOwnershipScope = typeof existing.ownershipScope === "string" ? existing.ownershipScope : null;
  if (existingOwnershipScope && existingOwnershipScope !== incoming.ownershipScope) {
    throw new FnError("failed-precondition", "ownershipScope cannot be changed after creation.");
  }

  const existingOwnerEntityId = typeof existing.ownerEntityId === "string" ? existing.ownerEntityId : null;
  if (existingOwnerEntityId !== null && existingOwnerEntityId !== incoming.ownerEntityId) {
    throw new FnError("failed-precondition", "ownerEntityId cannot be changed after creation.");
  }
}

function parseEvent(data: Record<string, unknown>): EventWriteInput {
  const parsed = eventWriteSchema.safeParse(data);
  if (!parsed.success) throw zodValidationError("Event", parsed.error.issues);
  return parsed.data;
}

export const createEvent: FnHandler = async (data, caller) => {
  assertContentManager(caller, "Events");
  const input = parseEvent(data);

  const businessIssues = validateEventBusinessRules(input);
  if (businessIssues.length > 0) throw businessValidationError("Event", businessIssues);

  const ref = doc({}, "events", input.id || undefined);
  if ((await adminDb.getDoc(ref)).exists()) {
    throw new FnError("already-exists", "Event already exists.");
  }

  await adminDb.setDoc(ref, {
    ...toFirestoreEventData(input),
    createdBy: caller.uid,
    updatedBy: caller.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await writeAuditLog({
    actorId: caller.uid,
    actionType: input.status === "published" ? "event.created_and_published" : "event.created",
    targetCollection: "events",
    targetId: ref.id,
    tenantId: input.tenantId,
    metadata: {
      promoted: input.promoted,
      promotionPackageId: input.promotionPackageId,
      promotionStatus: input.promotionStatus,
      visibility: input.visibility,
      publicationState: input.publicationState,
      status: input.status,
      eventDateTime: input.eventDateTime,
    },
  });

  return { id: ref.id, status: "ok" };
};

export const updateEvent: FnHandler = async (data, caller) => {
  assertContentManager(caller, "Events");
  const input = parseEvent(data);

  if (!input.id) {
    throw new FnError("invalid-argument", "Event id is required for updates.");
  }

  const businessIssues = validateEventBusinessRules(input);
  if (businessIssues.length > 0) throw businessValidationError("Event", businessIssues);

  const ref = doc({}, "events", input.id);
  const existingSnap = await adminDb.getDoc(ref);
  if (!existingSnap.exists()) {
    throw new FnError("not-found", "Event not found.");
  }

  const existing = existingSnap.data() ?? {};
  assertImmutableFields(existing, input);

  await adminDb.setDoc(
    ref,
    { ...toFirestoreEventData(input), updatedBy: caller.uid, updatedAt: serverTimestamp() },
    { merge: true },
  );

  await writeAuditLog({
    actorId: caller.uid,
    actionType: input.status === "published" ? "event.updated_or_published" : "event.updated",
    targetCollection: "events",
    targetId: input.id,
    tenantId: input.tenantId,
    metadata: {
      promoted: input.promoted,
      promotionPackageId: input.promotionPackageId,
      promotionStatus: input.promotionStatus,
      visibility: input.visibility,
      publicationState: input.publicationState,
      status: input.status,
      eventDateTime: input.eventDateTime,
      ...promotionChanges(existing, input, true),
    },
  });

  return { id: input.id, status: "ok" };
};
