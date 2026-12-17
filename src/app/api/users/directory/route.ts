import { NextResponse, type NextRequest } from "next/server";
import { requireAuthUser } from "@/lib/auth/server";
import { isRegisterableRole } from "@/lib/auth/types";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { getActiveTenantMembership } from "@/server/tenant-membership";
import { getTenantConfigById } from "@/tenants";

const text = (value: unknown) => typeof value === "string" ? value : "";
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

async function findAssignmentContacts(
  tenantId: string, userId: string, role: string, queryString: string,
) {
  const email = queryString.trim().toLowerCase();
  const digits = queryString.replace(/\D/g, "");
  const phoneKey = email.includes("@") || digits.length < 10 ? "" : digits.slice(-10);
  if (!email.includes("@") && !phoneKey) return [];
  const users: Array<Record<string, string>> = [];
  const admin = getSupabaseAdmin();
  for (let offset = 0; ; offset += 1000) {
    let query = admin.from("tenant_memberships")
      .select("user_id,user_type,users!tenant_memberships_user_id_fkey(user_type,full_name,first_name,last_name,email,phone_e164,data)")
      .eq("tenant_id", tenantId).eq("status", "active");
    if (role === "individual") query = query.eq("user_id", userId);
    const result = await query.order("user_id").range(offset, offset + 999);
    if (result.error) throw result.error;
    for (const raw of result.data ?? []) {
      const membership = raw as unknown as {
        user_id: string; user_type: string;
        users: { user_type: string; full_name: string; first_name: string | null; last_name: string | null;
          email: string; phone_e164: string | null; data: Record<string, unknown> | null } | null;
      };
      const profile = membership.users;
      if (!profile || profile.user_type === "superadmin" || !isRegisterableRole(membership.user_type)) continue;
      const data = profile.data ?? {};
      const phone = text(profile.phone_e164 ?? data.phone).trim();
      if (text(profile.email).trim().toLowerCase() !== email &&
          (!phoneKey || phone.replace(/\D/g, "").slice(-10) !== phoneKey)) continue;
      const fullName = text(profile.full_name || data.name).trim();
      const names = fullName.split(/\s+/);
      users.push({
        id: membership.user_id, userId: membership.user_id, tenantId, userType: membership.user_type,
        fullName, firstName: text(profile.first_name).trim() || names[0] || "",
        lastName: text(profile.last_name).trim() || names.slice(1).join(" "),
        phone, email: text(profile.email).trim(),
      });
    }
    if (result.data.length < 1000) break;
  }
  return users;
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireAuthUser(request);
    if (!user) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const tenantId = text(body.tenantId).trim();
    const queryString = text(body.queryString).trim();
    const target = body.targetUserType;
    const contactLookup = body.mode === "assignment-contact";
    if (!getTenantConfigById(tenantId) || (!contactLookup && !isRegisterableRole(target)) || queryString.length > 200 ||
        (body.mode !== undefined && !contactLookup)) {
      return NextResponse.json({ error: "Invalid search." }, { status: 400 });
    }
    const actor = await getActiveTenantMembership(user.id, tenantId);
    if (!actor) return NextResponse.json({ error: "Not authorized." }, { status: 403 });
    if (contactLookup) {
      return NextResponse.json({ users: await findAssignmentContacts(tenantId, user.id, actor.userType, queryString) });
    }
    if (!isRegisterableRole(target)) return NextResponse.json({ error: "Invalid search." }, { status: 400 });
    const tokens = queryString.toLowerCase().split(/\s+/).filter((token) => token.length >= 2);
    if (!tokens.length) return NextResponse.json({ users: [] });
    const allowed = target === "professional" ||
      (target === "company" && actor.userType === "individual") ||
      (target === "individual" && (actor.userType === "company" || actor.userType === "professional"));
    if (!allowed) return NextResponse.json({ error: "Not authorized." }, { status: 403 });

    const admin = getSupabaseAdmin();
    const tenant = await admin.from("tenants").select("search_config").eq("id", tenantId).maybeSingle();
    if (tenant.error) throw tenant.error;
    const config = tenant.data?.search_config;
    if (!config || config.enabled !== true || config[target] !== true) {
      return NextResponse.json({ error: "Search is unavailable." }, { status: 403 });
    }

    const users: Array<Record<string, unknown>> = [];
    for (let offset = 0; ; offset += 1000) {
      let query = admin.from("tenant_memberships")
        .select("user_id,user_type,associated_company_id,associated_professional_id,users!tenant_memberships_user_id_fkey(id,user_type,full_name,email,profile_photo_url,bio,professional_headline,data)")
        .eq("tenant_id", tenantId).eq("status", "active").eq("user_type", target).neq("user_id", user.id);
      if (actor.userType === "company" || actor.userType === "professional") {
        query = query.is("associated_company_id", null).is("associated_professional_id", null);
      }
      const result = await query.order("user_id").range(offset, offset + 999);
      if (result.error) throw result.error;
      for (const raw of result.data ?? []) {
        const row = raw as unknown as {
          user_id: string; user_type: string; associated_company_id: string | null;
          associated_professional_id: string | null;
          users: { user_type: string; full_name: string; email: string; profile_photo_url: string | null;
            bio: string | null; professional_headline: string | null; data: Record<string, unknown> | null } | null;
        };
        if (!row.users || row.users.user_type === "superadmin") continue;
        const data = row.users.data ?? {};
        const headline = text(row.users.professional_headline ?? data.professionalHeadline);
        const bio = text(row.users.bio ?? data.bio);
        const expertiseAreas = strings(data.expertiseAreas);
        const certifications = strings(data.certifications);
        const fields = [text(row.users.full_name), headline, bio, ...expertiseAreas, ...certifications];
        if (!tokens.some((token) => fields.some((field) => field.toLowerCase().includes(token)))) continue;
        users.push({
          id: row.user_id, userType: row.user_type, fullName: text(row.users.full_name),
          email: text(row.users.email), professionalHeadline: headline, bio, expertiseAreas, certifications,
          profilePhotoUrl: row.users.profile_photo_url ?? null,
          associatedCompanyId: row.associated_company_id, associatedProfessionalId: row.associated_professional_id,
        });
      }
      if (result.data.length < 1000) break;
    }
    return NextResponse.json({ users });
  } catch (error) {
    console.error("[users/directory] search failed", error instanceof Error ? error.message : "Database request failed");
    return NextResponse.json({ error: "Could not search users." }, { status: 500 });
  }
}
