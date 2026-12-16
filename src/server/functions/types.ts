import type { StudioRole } from "@/lib/auth/types";

export type FnErrorCode =
  | "unauthenticated"
  | "permission-denied"
  | "invalid-argument"
  | "not-found"
  | "failed-precondition"
  | "already-exists"
  | "resource-exhausted"
  | "internal";

const STATUS_BY_CODE: Record<FnErrorCode, number> = {
  unauthenticated: 401,
  "permission-denied": 403,
  "invalid-argument": 400,
  "not-found": 404,
  "failed-precondition": 412,
  "already-exists": 409,
  "resource-exhausted": 429,
  internal: 500,
};

/** Equivalent of Firebase HttpsError: carries a code the client can branch on. */
export class FnError extends Error {
  constructor(readonly code: FnErrorCode, message: string) {
    super(message);
  }
  get status(): number {
    return STATUS_BY_CODE[this.code];
  }
}

export type FnCaller = {
  uid: string;
  email: string | null;
  /** Shared identity with the role and associations for the requested studio. */
  profile: {
    id: string;
    tenantId: string;
    userType: StudioRole;
    status: string;
    fullName: string;
    associatedCompanyId: string | null;
  } | null;
};

export type FnHandler = (data: Record<string, unknown>, caller: FnCaller) => Promise<unknown>;
export type FnRegistry = Record<string, FnHandler>;

export function requireCaller(caller: FnCaller | null): FnCaller {
  if (!caller) throw new FnError("unauthenticated", "Authentication is required.");
  return caller;
}

export function requireSuperadmin(caller: FnCaller): void {
  if (caller.profile?.userType !== "superadmin" || caller.profile.status !== "active") {
    throw new FnError("permission-denied", "Only an active superadmin can perform this action.");
  }
}

export const str = (value: unknown): string => String(value ?? "").trim();
