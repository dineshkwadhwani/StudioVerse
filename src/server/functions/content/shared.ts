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

export function promotionChanges(
  existing: Record<string, unknown>,
  incoming: { promoted: boolean; promotionPackageId: string | null; promotionStatus: string },
  includePromoted: boolean,
): Record<string, unknown> {
  const changes: Record<string, unknown> = {};
  if (includePromoted && existing.promoted !== incoming.promoted) {
    changes.promotedChanged = { from: existing.promoted ?? false, to: incoming.promoted };
  }
  if ((existing.promotionPackageId ?? null) !== incoming.promotionPackageId) {
    changes.promotionPackageChanged = { from: existing.promotionPackageId ?? null, to: incoming.promotionPackageId };
  }
  if ((existing.promotionStatus ?? "none") !== incoming.promotionStatus) {
    changes.promotionStatusChanged = { from: existing.promotionStatus ?? "none", to: incoming.promotionStatus };
  }
  return changes;
}
