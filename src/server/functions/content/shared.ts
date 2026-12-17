import { collection, serverTimestamp } from "@/lib/db/firestore";
import { adminDb } from "@/server/db";
import { FnError, type FnCaller, type FnErrorCode } from "@/server/functions/types";

/** FnError carrying the structured details the callable HttpsError used to expose ({fieldErrors, issues}). */
export class FnValidationError extends FnError {
  constructor(code: FnErrorCode, message: string, readonly details?: Record<string, unknown>) {
    super(code, message);
  }
}
type ZodIssueLike = { path: Array<PropertyKey>; message: string };

export function toFieldErrorsFromZodIssues(issues: ZodIssueLike[]): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of issues) {
    const field = issue.path[0];
    if (typeof field === "string" && !fieldErrors[field]) {
      fieldErrors[field] = issue.message;
    }
  }
  return fieldErrors;
}

export function zodValidationError(label: string, issues: ZodIssueLike[]): FnValidationError {
  return new FnValidationError("invalid-argument", `${label} validation failed.`, {
    fieldErrors: toFieldErrorsFromZodIssues(issues),
    issues: issues.map((issue) => issue.message),
  });
}

export function businessValidationError(label: string, issues: string[]): FnValidationError {
  return new FnValidationError("invalid-argument", `${label} validation failed.`, { issues });
}

export function assertContentManager(caller: FnCaller, label: string): void {
  const profile = caller.profile;
  if (!profile) {
    throw new FnError("permission-denied", "User profile not found.");
  }
  const isAllowedRole =
    profile.userType === "superadmin" || profile.userType === "company" || profile.userType === "professional";
  if (!isAllowedRole || profile.status !== "active") {
    throw new FnError(
      "permission-denied",
      `Only active superadmins, companies, or professionals can manage ${label}.`,
    );
  }
}

export function assertContentTenant(caller: FnCaller, tenantId: string): void {
  if (caller.profile?.userType !== "superadmin" && caller.profile?.tenantId !== tenantId) {
    throw new FnError("permission-denied", "You cannot manage content in another studio.");
  }
}

type ContentInput = {
  tenantId: string;
  tenantIds: string[];
  ownershipScope: string;
  ownerEntityId: string | null;
  status: string;
  publicationState: string;
  visibility: string;
  promoted: boolean;
  promotionStatus: string;
  listingStatus: string;
  promotionPackageId: string | null;
  listingPackageId: string | null;
};

function isPrivatePublication(input: ContentInput): boolean {
  return input.visibility === "private" && input.listingStatus === "none" &&
    !input.listingPackageId && input.promotionStatus === "none" &&
    !input.promotionPackageId && !input.promoted;
}

export function scopeCreatorInput<T extends ContentInput>(caller: FnCaller, input: T): T {
  assertContentTenant(caller, input.tenantId);
  if (caller.profile?.userType === "superadmin") return input;
  if (input.tenantIds.some((id) => id !== input.tenantId)) {
    throw new FnError("permission-denied", "Content cannot be shared with another studio.");
  }
  return {
    ...input,
    tenantIds: [input.tenantId],
    ownershipScope: caller.profile?.userType ?? "",
    ownerEntityId: caller.uid,
  };
}

export function assertContentOwner(caller: FnCaller, existing: Record<string, unknown>, tenantId: string): void {
  if (existing.tenantId !== tenantId) throw new FnError("permission-denied", "Content belongs to another studio.");
  if (caller.profile?.userType === "superadmin") return;
  if (existing.createdBy !== caller.uid || existing.ownerEntityId !== caller.uid ||
      existing.ownershipScope !== caller.profile?.userType) {
    throw new FnError("permission-denied", "Only the content owner can manage this item.");
  }
}

export function assertNewContentPlacement(caller: FnCaller, input: ContentInput): void {
  if (input.promoted || input.promotionStatus === "promoted" ||
      input.listingStatus === "approved" || input.listingStatus === "rejected") {
    throw new FnError("failed-precondition", "Placement approval must use the placement workflow.");
  }
  if (input.visibility === "private" && (input.status === "published" || input.publicationState === "published") &&
      !isPrivatePublication(input)) {
    throw new FnError("failed-precondition", "Private content cannot have a listing or promotion.");
  }
  if ((caller.profile?.userType !== "superadmin" || input.ownershipScope !== "platform") &&
      (input.status === "published" || input.publicationState === "published") && !isPrivatePublication(input)) {
    throw new FnError("permission-denied", "Publication requires approval.");
  }
}

export function preserveContentPlacement(
  caller: FnCaller,
  existing: Record<string, unknown>,
  incoming: ContentInput,
  output: Record<string, unknown>,
  options?: { allowCreditsChange?: boolean },
): Record<string, unknown> {
  for (const field of ["creditsRequired", "cost"]) {
    if (field === "creditsRequired" && options?.allowCreditsChange) continue;
    if (field in output && Number(output[field] ?? 0) !== Number(existing[field] ?? 0)) {
      throw new FnError("failed-precondition", "Content pricing cannot be changed through this operation.");
    }
  }
  if (caller.profile?.userType !== "superadmin" || existing.ownershipScope !== "platform") {
    const becomingPublished = (incoming.status === "published" && existing.status !== "published") ||
      (incoming.publicationState === "published" && existing.publicationState !== "published");
    const makingPublishedPublic = incoming.visibility === "public" && existing.visibility !== "public" &&
      (existing.status === "published" || existing.publicationState === "published");
    const storedPlacementIsEmpty = (!existing.listingStatus || existing.listingStatus === "none") &&
      !existing.listingPackageId && (!existing.promotionStatus || existing.promotionStatus === "none") &&
      !existing.promotionPackageId && !existing.promoted && !existing.promotionCharge &&
      !existing.promotionChargeTxId && !existing.listingChargeTxId;
    if (makingPublishedPublic || (becomingPublished && !(isPrivatePublication(incoming) && storedPlacementIsEmpty))) {
      throw new FnError("permission-denied", "Publication requires approval.");
    }
  }
  const result = { ...output };
  for (const field of ["creditsRequired", "cost", "promoted", "promotionPackageId", "promotionStatus", "listingPackageId", "listingStatus"]) {
    if (field === "creditsRequired" && options?.allowCreditsChange) continue;
    delete result[field];
  }
  if ((existing.listingStatus && existing.listingStatus !== "none") ||
      existing.publicationState === "pending_publication_review") {
    delete result.status;
    delete result.publicationState;
    delete result.publishedAt;
    delete result.archivedAt;
    delete result.cancelledAt;
  }
  return result;
}

export function nextContentVersion(value: unknown): Date {
  const previous = value && typeof value === "object" && "toMillis" in value && typeof value.toMillis === "function"
    ? Number(value.toMillis())
    : value instanceof Date ? value.getTime() : Date.parse(String(value ?? ""));
  return new Date(Math.max(Date.now(), Number.isFinite(previous) ? previous + 1 : 0));
}

type AuditLogInput = {
  actorId: string;
  actionType: string;
  targetCollection: string;
  targetId: string;
  tenantId: string;
  metadata?: Record<string, unknown>;
};

// Audit failures must never fail the business operation.
export async function writeAuditLog(entry: AuditLogInput): Promise<void> {
  try {
    await adminDb.addDoc(collection({}, "auditLogs"), {
      actorId: entry.actorId,
      actionType: entry.actionType,
      targetCollection: entry.targetCollection,
      targetId: entry.targetId,
      tenantId: entry.tenantId,
      metadata: entry.metadata ?? {},
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    console.error("Failed to write audit log", error, entry);
  }
}
