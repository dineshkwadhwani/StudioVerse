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
  const existing = await admin.from("users").select("id").eq("id", user.id).maybeSingle();
  if (existing.data) {
    return NextResponse.json({ error: "You are already registered." }, { status: 409 });
  }

  const inserted = await admin
    .from("users")
    .insert({
      id: user.id,
      tenant_id: tenantId,
      email: user.email.toLowerCase(),
      phone_e164: cleanPhone(body.phone),
      full_name: fullName,
      user_type: userType,
      status: "active",
      company_name: userType === "company" ? companyName : null,
      assignment_eligible: true,
      last_login_at: new Date().toISOString(),
      data: position ? { companyPosition: position } : {},
    })
    .select("*")
    .single();

  if (inserted.error) {
    console.error("[auth/register] insert failed", inserted.error.message);
    const duplicate = inserted.error.code === "23505";
    return NextResponse.json(
      { error: duplicate ? "This email is already registered with another studio." : "Registration failed. Please try again." },
      { status: duplicate ? 409 : 500 },
    );
  }

  return NextResponse.json({ profile: toSessionProfile(inserted.data) });
}
