import { NextResponse, type NextRequest } from "next/server";
import { requireAuthUser, toSessionProfile } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { getTenantConfigById } from "@/tenants";
import { isRegisterableRole } from "@/lib/auth/types";

function cleanPhone(value: unknown): string | null {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (!digits) return null;
  if (digits.length === 10) return `+91${digits}`;
  return `+${digits}`;
}

// Creates the profile for a verified email. Role and tenant are validated here; the email always comes from the session.
export async function POST(request: NextRequest) {
  const user = await requireAuthUser(request);
  if (!user?.email) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const tenantId = String(body.tenantId ?? "").trim();
  const userType = body.userType;
  const fullName = String(body.fullName ?? "").trim();
  const companyName = String(body.companyName ?? "").trim();
  const position = String(body.position ?? "").trim();

  if (!getTenantConfigById(tenantId)) {
    return NextResponse.json({ error: "Unknown studio." }, { status: 400 });
  }
  if (!isRegisterableRole(userType)) {
    return NextResponse.json({ error: "Invalid role." }, { status: 400 });
  }
  if (!fullName) {
    return NextResponse.json({ error: "Please enter your name." }, { status: 400 });
  }
  if (userType === "company" && !companyName) {
    return NextResponse.json({ error: "Please enter your company name." }, { status: 400 });
  }

  const admin = getSupabaseAdmin();
  const existing = await admin.from("users").select("status, user_type").eq("id", user.id).maybeSingle();
  if (existing.error) {
    console.error("[auth/register] profile lookup failed", existing.error.message);
    return NextResponse.json({ error: "Registration failed. Please try again." }, { status: 500 });
  }
  if (existing.data?.user_type === "superadmin") {
    return NextResponse.json({ error: "Superadmins cannot register as studio users." }, { status: 403 });
  }
  const membership = await admin.from("tenant_memberships").select("status")
    .eq("user_id", user.id).eq("tenant_id", tenantId).maybeSingle();
  if (membership.error) {
    console.error("[auth/register] membership lookup failed", membership.error.message);
    return NextResponse.json({ error: "Registration failed. Please try again." }, { status: 500 });
  }
  if (membership.data) {
    return NextResponse.json({ error: membership.data.status === "active" ? "You are already registered." : "This studio membership is inactive." }, { status: membership.data.status === "active" ? 409 : 403 });
  }
  const invitation = await admin.from("invitations").select("id")
    .eq("tenant_id", tenantId).eq("email", user.email.toLowerCase()).eq("status", "pending").limit(1);
  if (invitation.error) {
    console.error("[auth/register] invitation lookup failed", invitation.error.message);
    return NextResponse.json({ error: "Registration failed. Please try again." }, { status: 500 });
  }
  if (invitation.data?.length) {
    return NextResponse.json({ error: "You have a pending invitation. Sign in to accept it." }, { status: 409 });
  }
  const registered = await admin.rpc("register_tenant_membership", {
    p_user_id: user.id,
    p_tenant_id: tenantId,
    p_email: user.email.toLowerCase(),
    p_user_type: userType,
    p_full_name: fullName,
    p_phone: cleanPhone(body.phone),
    p_company_name: userType === "company" ? companyName : null,
    p_position: position || null,
  });

  if (registered.error || !registered.data) {
    if (registered.error) console.error("[auth/register] registration failed", registered.error.message);
    const duplicate = registered.error?.code === "23505";
    return NextResponse.json(
      { error: duplicate ? "You are already registered." : "Registration failed. Please try again." },
      { status: duplicate ? 409 : 500 },
    );
  }
  return NextResponse.json({ profile: toSessionProfile({
    ...registered.data, associated_company_id: null, associated_professional_id: null,
  }) });
}
