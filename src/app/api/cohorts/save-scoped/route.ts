import { NextResponse, type NextRequest } from "next/server";
import { requireAuthUser } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { getTenantConfigById } from "@/tenants";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  const actor = await requireAuthUser(request);
  if (!actor) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const body = await request.json().catch(() => null);
  const tenantId = typeof body?.tenantId === "string" ? body.tenantId.trim() : "";
  const cohortId = typeof body?.cohortId === "string" ? body.cohortId.trim() : "";
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const professionalId = typeof body?.professionalId === "string" ? body.professionalId.trim() : null;
  const memberIds: unknown = body?.memberIds;
  const invitations: unknown = body?.newInvitations;
  if (!getTenantConfigById(tenantId) || !name ||
      (body?.professionalId != null && (!professionalId || !uuid.test(professionalId))) ||
      !Array.isArray(memberIds) || memberIds.length < 2 ||
      !memberIds.every((id) => typeof id === "string" && id.trim().length > 0) ||
      new Set(memberIds).size !== memberIds.length || !Array.isArray(invitations)) {
    return NextResponse.json({ error: "Invalid cohort details." }, { status: 400 });
  }
  try {
    const result = await getSupabaseAdmin().rpc("save_cohort_with_memberships", {
      p_actor_id: actor.id, p_tenant_id: tenantId, p_cohort_id: cohortId || null,
      p_name: name, p_professional_id: professionalId, p_member_ids: memberIds,
      p_new_invitations: invitations,
    });
    if (result.error) {
      if (result.error.code === "42501") {
        return NextResponse.json({ error: "Cohort or members are outside your active studio scope." }, { status: 403 });
      }
      if (result.error.code === "22023") return NextResponse.json({ error: "Invalid cohort details." }, { status: 400 });
      if (result.error.code === "23505") return NextResponse.json({ error: "An invitation or membership already exists. Please try again.", }, { status: 409 });
      throw result.error;
    }
    return NextResponse.json(result.data);
  } catch {
    console.error("[cohorts/save-scoped] request failed");
    return NextResponse.json({ error: "Could not save this cohort." }, { status: 500 });
  }
}
