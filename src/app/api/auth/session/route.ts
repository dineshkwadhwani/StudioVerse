import { NextResponse, type NextRequest } from "next/server";
import { requireAuthUser, toSessionProfile } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { getTenantConfigById } from "@/tenants";
import { isRegisterableRole, type SessionBootstrapResult } from "@/lib/auth/types";

// Superadmin portal sign-in; only superadmin profiles resolve here.
const PLATFORM_TENANT_ID = "platform";

// Called right after OTP verification: resolves the profile, claiming a pending invitation by email if needed.
export async function POST(request: NextRequest) {
  const user = await requireAuthUser(request);
  if (!user?.email) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as { tenantId?: unknown; claimInvitation?: unknown };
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
  if (row?.user_type === "superadmin" && row.status !== "active") {
    return NextResponse.json({ error: "This account is inactive." }, { status: 403 });
  }

  let claimed = false;
  if (isPlatform && !row && body.claimInvitation !== false) {
    const invitation = await admin.from("invitations").select("user_type")
      .eq("tenant_id", tenantId).eq("email", email).eq("status", "pending")
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (invitation.error) {
      return NextResponse.json({ error: "Could not load your profile." }, { status: 500 });
    }
    if (invitation.data?.user_type === "superadmin") {
      const claim = await admin.rpc("claim_invitation", {
        p_user_id: user.id, p_email: email, p_tenant_id: tenantId,
      });
      if (claim.error) {
        return NextResponse.json({ error: "Could not load your profile." }, { status: 500 });
      }
      row = claim.data?.id ? claim.data : null;
      claimed = Boolean(row);
      if (row?.user_type === "superadmin" && row.status !== "active") {
        return NextResponse.json({ error: "This account is inactive." }, { status: 403 });
      }
    }
  }
  if (isPlatform && row?.user_type !== "superadmin") {
    return NextResponse.json({ status: "no-profile" } satisfies SessionBootstrapResult);
  }

  if (!isPlatform && row?.user_type !== "superadmin") {
    let membership = await admin.from("tenant_memberships").select("user_type, status, associated_company_id, associated_professional_id")
      .eq("user_id", user.id).eq("tenant_id", tenantId).maybeSingle();
    if (membership.error) {
      console.error("[auth/session] membership lookup failed", membership.error.message);
      return NextResponse.json({ error: "Could not load your profile." }, { status: 500 });
    }
    if (membership.data) {
      if (membership.data.status !== "active") {
        return NextResponse.json({ error: "This studio membership is inactive." }, { status: 403 });
      }
      if (!row) {
        return NextResponse.json({ error: "Could not load your profile." }, { status: 500 });
      }
    } else if (body.claimInvitation !== false) {
      const claim = await admin.rpc("claim_tenant_invitation", {
        p_user_id: user.id, p_email: email, p_tenant_id: tenantId,
      });
      if (claim.error) {
        console.error("[auth/session] claim failed", claim.error.message);
        return NextResponse.json({ error: "Could not load your profile." }, { status: 500 });
      }
      row = claim.data?.id ? claim.data : null;
      claimed = Boolean(row);
      if (claimed) {
        membership = await admin.from("tenant_memberships").select("user_type, status, associated_company_id, associated_professional_id")
          .eq("user_id", user.id).eq("tenant_id", tenantId).maybeSingle();
        if (membership.data?.status === "inactive") {
          return NextResponse.json({ error: "This studio membership is inactive." }, { status: 403 });
        }
        if (membership.error || !membership.data) {
          return NextResponse.json({ error: "Could not load your profile." }, { status: 500 });
        }
      }
    } else {
      row = null;
    }
    if (row && membership.data) {
      if (!isRegisterableRole(membership.data.user_type)) {
        return NextResponse.json({ error: "Could not load your profile." }, { status: 500 });
      }
      row = { ...row, tenant_id: tenantId, user_type: membership.data.user_type,
        associated_company_id: membership.data.associated_company_id,
        associated_professional_id: membership.data.associated_professional_id };
    }
  }

  if (!row) {
    return NextResponse.json({ status: "no-profile" } satisfies SessionBootstrapResult);
  }

  await admin.from("users").update({ last_login_at: new Date().toISOString() }).eq("id", user.id);

  const result: SessionBootstrapResult = { status: "ok", profile: toSessionProfile(row), claimed };
  return NextResponse.json(result);
}
