import { NextResponse, type NextRequest } from "next/server";
import { requireAuthUser } from "@/lib/auth/server";
import { adminDb } from "@/server/db";
import { doc } from "@/lib/db/firestore";
import { functionRegistry } from "@/server/functions";
import { FnError, type FnCaller } from "@/server/functions/types";
import { getActiveTenantMembership } from "@/server/tenant-membership";
import { getTenantConfigById } from "@/tenants";

export const maxDuration = 60;

async function resolveCaller(request: NextRequest, data: Record<string, unknown>): Promise<FnCaller | null> {
  const user = await requireAuthUser(request);
  if (!user) return null;

  const snapshot = await adminDb.getDoc(doc({}, "users", user.id));
  const row = snapshot.exists() ? snapshot.data() : null;
  if (!row) {
    return { uid: user.id, email: user.email ?? null, profile: null };
  }
  if (row.userType === "superadmin") {
    if (row.status !== "active") throw new FnError("permission-denied", "This account is inactive.");
    return {
      uid: user.id,
      email: user.email ?? null,
      profile: {
        id: user.id, tenantId: String(row.tenantId ?? ""), userType: "superadmin",
        status: "active", fullName: String(row.fullName ?? ""), associatedCompanyId: null,
      },
    };
  }

  const headerTenant = request.headers.get("x-studio-id")?.trim() ?? "";
  const bodyTenant = typeof data.tenantId === "string" ? data.tenantId.trim() : "";
  if (headerTenant && bodyTenant && headerTenant !== bodyTenant) {
    throw new FnError("permission-denied", "Studio context does not match the request.");
  }
  const tenantId = headerTenant || bodyTenant;
  if (!getTenantConfigById(tenantId)) {
    throw new FnError("permission-denied", "A valid studio context is required.");
  }
  const membership = await getActiveTenantMembership(user.id, tenantId);
  if (!membership) throw new FnError("permission-denied", "An active studio membership is required.");
  return {
    uid: user.id,
    email: user.email ?? null,
    profile: {
      id: user.id, tenantId, userType: membership.userType, status: "active",
      fullName: String(row.fullName ?? ""), associatedCompanyId: membership.associatedCompanyId,
    },
  };
}

// Single entry point replacing Firebase callable functions: POST /api/fn/<name> with { data }.
export async function POST(request: NextRequest, context: { params: Promise<{ name: string }> }) {
  const { name } = await context.params;
  const handler = functionRegistry[name];
  if (!handler) {
    return NextResponse.json({ error: { code: "not-found", message: `Unknown function "${name}".` } }, { status: 404 });
  }

  try {
    const body = (await request.json().catch(() => ({}))) as { data?: Record<string, unknown> };
    const data = body.data && typeof body.data === "object" && !Array.isArray(body.data) ? body.data : {};
    const caller = await resolveCaller(request, data);
    if (!caller) throw new FnError("unauthenticated", "Authentication is required.");
    const result = await handler(data, caller);
    return NextResponse.json({ data: result ?? null });
  } catch (error) {
    if (error instanceof FnError) {
      return NextResponse.json({ error: { code: error.code, message: error.message, details: (error as { details?: unknown }).details } }, { status: error.status });
    }
    console.error(`[fn:${name}]`, error);
    return NextResponse.json({ error: { code: "internal", message: "Something went wrong. Please try again." } }, { status: 500 });
  }
}
