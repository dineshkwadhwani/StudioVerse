import { NextResponse, type NextRequest } from "next/server";
import { requireAuthUser } from "@/lib/auth/server";
import { isRegisterableRole } from "@/lib/auth/types";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function authorize(request: NextRequest) {
  const user = await requireAuthUser(request);
  if (!user) return null;
  const admin = getSupabaseAdmin();
  const result = await admin.from("users").select("user_type,status").eq("id", user.id).maybeSingle();
  if (result.error) {
    console.error("[admin/memberships] actor lookup failed", result.error.message);
    throw new Error("Could not verify access.");
  }
  return result.data?.user_type === "superadmin" && result.data.status === "active" ? user : null;
}

export async function GET(request: NextRequest) {
  try {
    if (!await authorize(request)) return NextResponse.json({ error: "Not authorized." }, { status: 403 });
    const admin = getSupabaseAdmin();
    const memberships: unknown[] = [];
    const users: unknown[] = [];
    for (let offset = 0; ; offset += 1000) {
      const result = await admin.from("users")
        .select("id,full_name,email,phone_e164,user_type,status,tenant_id,company_name,created_at,updated_at")
        .order("id").range(offset, offset + 999);
      if (result.error) {
        console.error("[admin/memberships] user list failed", result.error.message);
        return NextResponse.json({ error: "Could not load studio memberships." }, { status: 500 });
      }
      users.push(...result.data);
      if (result.data.length < 1000) break;
    }
    for (let offset = 0; ; offset += 1000) {
      const result = await admin.from("tenant_memberships")
        .select("user_id,tenant_id,user_type,status,company_name,associated_company_id,associated_professional_id,updated_at")
        .order("user_id").order("tenant_id").range(offset, offset + 999);
      if (result.error) {
        console.error("[admin/memberships] list failed", result.error.message);
        return NextResponse.json({ error: "Could not load studio memberships." }, { status: 500 });
      }
      memberships.push(...result.data);
      if (result.data.length < 1000) break;
    }
    return NextResponse.json({ users, memberships });
  } catch (error) {
    console.error("[admin/memberships] list error", error instanceof Error ? error.message : "Unexpected error");
    return NextResponse.json({ error: "Could not load studio memberships." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await authorize(request);
    if (!actor) return NextResponse.json({ error: "Not authorized." }, { status: 403 });
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const id = typeof body.userId === "string" ? body.userId : "";
    const tenantId = typeof body.tenantId === "string" ? body.tenantId.trim() : "";
    const role = body.userType;
    const status = body.status;
    const name = typeof body.fullName === "string" ? body.fullName.trim() : null;
    const phone = typeof body.phone === "string" ? body.phone.trim() : null;
    const companyName = typeof body.companyName === "string" ? body.companyName.trim() : "";
    const companyId = body.associatedCompanyId || null;
    const professionalId = body.associatedProfessionalId || null;
    const userUpdatedAt = body.userUpdatedAt;
    const membershipUpdatedAt = body.membershipUpdatedAt;
    if (!UUID.test(id) || !tenantId ||
        (body.fullName != null && typeof body.fullName !== "string") ||
        (body.phone != null && typeof body.phone !== "string") ||
        (name !== null && !name) || (phone && !/^\+[0-9]{9,15}$/.test(phone)) ||
        (status !== "active" && status !== "inactive") ||
        !(isRegisterableRole(role) || role === "superadmin") ||
        (tenantId === "platform") !== (role === "superadmin") ||
        typeof userUpdatedAt !== "string" || !userUpdatedAt ||
        (tenantId !== "platform" && (typeof membershipUpdatedAt !== "string" || !membershipUpdatedAt)) ||
        (companyId !== null && (typeof companyId !== "string" || !UUID.test(companyId))) ||
        (professionalId !== null && (typeof professionalId !== "string" || !UUID.test(professionalId)))) {
      return NextResponse.json({ error: "Invalid user details." }, { status: 400 });
    }
    const result = await getSupabaseAdmin().rpc("admin_update_user_membership", {
      p_actor_id: actor.id, p_user_id: id, p_tenant_id: tenantId, p_user_type: role, p_status: status,
      p_full_name: name, p_phone: phone, p_company_name: companyName,
      p_company_id: companyId, p_professional_id: professionalId,
      p_expected_user_updated_at: userUpdatedAt,
      p_expected_membership_updated_at: tenantId === "platform" ? null : membershipUpdatedAt,
    });
    if (result.error) {
      console.error("[admin/memberships] update failed", result.error.message);
      const conflict = ["40001", "23503", "P0002"].includes(result.error.code);
      const invalid = result.error.code === "22023";
      return NextResponse.json({
        error: conflict ? "The user or studio membership changed or has dependent associations. Refresh and try again."
          : invalid ? "Invalid studio membership or associations." : "Could not save the user.",
      }, { status: conflict ? 409 : invalid ? 400 : 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[admin/memberships] update error", error instanceof Error ? error.message : "Unexpected error");
    return NextResponse.json({ error: "Could not save the user." }, { status: 500 });
  }
}
