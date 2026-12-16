import { NextResponse, type NextRequest } from "next/server";
import { requireAuthUser, toSessionProfile } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { getTenantConfigById } from "@/tenants";
import type { SessionBootstrapResult } from "@/lib/auth/types";

// Superadmin portal sign-in; only superadmin profiles resolve here.
const PLATFORM_TENANT_ID = "platform";

// Called right after OTP verification: resolves the profile, claiming a pending invitation by email if needed.
export async function POST(request: NextRequest) {
  const user = await requireAuthUser(request);
  if (!user?.email) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as { tenantId?: unknown };
  const tenantId = String(body.tenantId ?? "").trim();
  const isPlatform = tenantId === PLATFORM_TENANT_ID;
  if (!isPlatform && !getTenantConfigById(tenantId)) {
    return NextResponse.json({ error: "Unknown studio." }, { status: 400 });
  }

  const admin = getSupabaseAdmin();
  const email = user.email.toLowerCase();

  // A profile created by invitation or an earlier registration. Claim only applies to this studio.
  const existing = await admin.from("users").select("*").eq("id", user.id).maybeSingle();
  if (existing.error) {
    console.error("[auth/session] profile lookup failed", existing.error.message);
    return NextResponse.json({ error: "Could not load your profile." }, { status: 500 });
  }

  let row = existing.data;
  let claimed = false;

  if (!row) {
    const claim = await admin.rpc("claim_invitation", { p_user_id: user.id, p_email: email, p_tenant_id: tenantId });
    if (claim.error) {
      console.error("[auth/session] claim failed", claim.error.message);
      return NextResponse.json({ error: "Could not load your profile." }, { status: 500 });
    }
    // A composite-returning RPC yields an all-null row when nothing was claimed.
    row = claim.data?.id ? claim.data : null;
    claimed = Boolean(row);
  }

  if (!row) {
    const result: SessionBootstrapResult = { status: "no-profile" };
    return NextResponse.json(result);
  }

  if (isPlatform && row.user_type !== "superadmin") {
    return NextResponse.json({ status: "no-profile" } satisfies SessionBootstrapResult);
  }

  // One account per email across studios; superadmins may sign in anywhere.
  if (!isPlatform && row.user_type !== "superadmin" && row.tenant_id !== tenantId) {
    const result: SessionBootstrapResult = { status: "wrong-studio", tenantId: row.tenant_id };
    return NextResponse.json(result);
  }

  await admin.from("users").update({ last_login_at: new Date().toISOString() }).eq("id", user.id);

  const result: SessionBootstrapResult = { status: "ok", profile: toSessionProfile(row), claimed };
  return NextResponse.json(result);
}
