import "server-only";
import type { NextRequest } from "next/server";
import { requireAuthUser } from "@/lib/auth/server";
import { doc } from "@/lib/db/firestore";
import { adminDb } from "@/server/db";
import { type FnCaller } from "@/server/functions/types";

export class AdminAuthError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function requireActiveSuperadmin(request: NextRequest): Promise<FnCaller> {
  const user = await requireAuthUser(request);
  if (!user) {
    throw new AdminAuthError("Authentication is required.", 401);
  }

  const snapshot = await adminDb.getDoc(doc({}, "users", user.id));
  const profile = snapshot.exists() ? snapshot.data() : null;
  if (profile?.userType !== "superadmin" || profile.status !== "active") {
    throw new AdminAuthError("Only active superadmins can manage program imports.", 403);
  }

  return {
    uid: user.id,
    email: user.email ?? null,
    profile: {
      id: user.id,
      tenantId: String(profile.tenantId ?? ""),
      userType: "superadmin",
      status: "active",
      fullName: String(profile.fullName ?? ""),
      associatedCompanyId: null,
    },
  };
}
