import { NextResponse, type NextRequest } from "next/server";
import { requireAuthUser } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { getActiveTenantMembership } from "@/server/tenant-membership";
import { getTenantConfigById } from "@/tenants";
import { getTenantDisplayName, resolveTemplateForTenant } from "@/lib/notifications/templateResolver";
import { normalizePhoneE164 } from "@/lib/phone";
import type { InvitationDeliveryStatus } from "@/types/invitation";

type Role = "company" | "professional" | "individual";
type Membership = {
  user_id: string;
  tenant_id: string;
  user_type: Role;
  status: string;
  associated_company_id: string | null;
  associated_professional_id: string | null;
  company_name: string | null;
};
type Profile = {
  id: string;
  email: string;
  full_name: string;
  first_name: string | null;
  last_name: string | null;
  phone_e164: string | null;
  user_type: string;
  status: string;
};

const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const fields = "id,email,full_name,first_name,last_name,phone_e164,user_type,status";
const membershipFields = "user_id,tenant_id,user_type,status,associated_company_id,associated_professional_id,company_name";

function managedUser(profile: Profile, membership: Membership) {
  return {
    id: profile.id, userId: profile.id, uid: profile.id, tenantId: membership.tenant_id,
    userType: membership.user_type, status: membership.status, fullName: profile.full_name,
    firstName: profile.first_name ?? "", lastName: profile.last_name ?? "", email: profile.email,
    phoneE164: profile.phone_e164 ?? "", companyName: membership.company_name ?? "",
    associatedCompanyId: membership.associated_company_id,
    associatedProfessionalId: membership.associated_professional_id,
  };
}

function pendingUser(inv: Record<string, unknown>) {
  return {
    id: inv.id, userId: inv.id, tenantId: inv.tenant_id, userType: inv.user_type,
    status: "active", firstName: inv.first_name, lastName: inv.last_name, fullName: inv.full_name,
    email: inv.email, phoneE164: inv.phone_e164, companyName: inv.company_name,
    associatedCompanyId: inv.associated_company_id, associatedProfessionalId: inv.associated_professional_id,
    createdByUserId: inv.created_by_user_id, createdByRole: inv.created_by_role,
    isPending: true, invitationId: inv.id,
  };
}

async function welcome(tenantId: string, name: string, email: string): Promise<InvitationDeliveryStatus> {
  const admin = getSupabaseAdmin();
  let status: InvitationDeliveryStatus = "failed";
  let reason = "Invitation email delivery failed.";
  let providerMessageId = "";
  try {
    const { data: tenant, error } = await admin.from("tenants")
      .select("mail_config,data").eq("id", tenantId).maybeSingle();
    if (error) throw error;
    const config = tenant?.mail_config;
    if (tenant?.data?.notificationSettings?.toggles?.managedUserWelcome === false || !config?.enabled) {
      status = "blocked";
      reason = "Tenant notifications are disabled.";
    } else if (!config.fromEmail || !config.fromName || !process.env.RESEND_API_KEY) {
      reason = "Email sender is not configured.";
    } else {
      const tenantName = getTenantDisplayName(tenantId);
      const template = resolveTemplateForTenant(tenantId, "managedUserWelcome");
      const render = (s: string) => s.replace(/\{\{\s*(\w+)\s*\}\}/g,
        (_match, key: string) => ({ recipientName: name, tenantName } as Record<string, string>)[key] ?? "");
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: `${config.fromName} <${config.fromEmail}>`, to: [email],
          subject: render(template?.subject ?? "Invitation to {{tenantName}}"),
          text: `${render((template?.body ?? "Dear {{recipientName}},\n\nYou have been invited to join {{tenantName}}.")
            .replace("An account has been created for you on", "You have been invited to join"))}\n\nSign in using this email address to accept your invitation.`,
        }),
      });
      if (response.ok) {
        status = "sent";
        reason = "Invitation email accepted by provider.";
        const payload = await response.json().catch(() => ({}));
        providerMessageId = text(payload.id);
      }
    }
  } catch {
    // Keep an accepted provider response even if reading its metadata fails.
  }
  try {
    const log = await admin.from("notification_logs").insert({
      tenant_id: tenantId, notification_type: "managedUserWelcome", status, reason,
      recipient_name: name, recipient_email: email, provider_message_id: providerMessageId,
      metadata: { source: "createScopedInvitation" },
    });
    if (log.error) console.error("[users/create-scoped] notification logging failed");
  } catch {
    console.error("[users/create-scoped] notification logging failed");
  }
  return status;
}

export async function POST(request: NextRequest) {
  const requestId = crypto.randomUUID();
  const fail = (error: string, status: number) => NextResponse.json({ error, requestId }, { status });
  try {
    const actor = await requireAuthUser(request);
    if (!actor) return fail("Unauthorized.", 401);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) return fail("Invalid request.", 400);
    const tenantId = text(body.tenantId);
    if (!getTenantConfigById(tenantId)) return fail("Unknown studio.", 400);
    const admin = getSupabaseAdmin();
    const actorProfile = await admin.from("users").select(fields).eq("id", actor.id).maybeSingle();
    if (actorProfile.error) throw actorProfile.error;
    if (!actorProfile.data) return fail("Account cannot manage studio users.", 403);
    const isSuperadmin = actorProfile.data.user_type === "superadmin" && actorProfile.data.status === "active";
    if (actorProfile.data.user_type === "superadmin" && !isSuperadmin) return fail("Account is inactive.", 403);
    const membership = isSuperadmin ? null : await getActiveTenantMembership(actor.id, tenantId);
    const action = text(body.action) || "create";
    if (action === "identity") {
      if (!isSuperadmin && !membership) return fail("An active studio membership is required.", 403);
      const targetId = text(body.userId);
      if (!targetId) return fail("User is required.", 400);
      const targetMembership = await getActiveTenantMembership(targetId, tenantId);
      if (!targetMembership) return NextResponse.json({ user: null });
      const target = await admin.from("users").select(fields).eq("id", targetId).maybeSingle();
      if (target.error) throw target.error;
      if (!target.data || target.data.user_type === "superadmin") return NextResponse.json({ user: null });
      return NextResponse.json({ user: managedUser(target.data as Profile, {
        user_id: targetId, tenant_id: tenantId, user_type: targetMembership.userType, status: "active",
        associated_company_id: targetMembership.associatedCompanyId,
        associated_professional_id: targetMembership.associatedProfessionalId,
        company_name: targetMembership.companyName,
      }) });
    }
    if (!membership || (membership.userType !== "company" && membership.userType !== "professional")) {
      return fail("An active company or professional membership is required.", 403);
    }

    const companyId: string | null = membership.userType === "company" ? actor.id : membership.associatedCompanyId;
    let companyName = membership.companyName ?? "";
    if (companyId && membership.userType === "professional") {
      const company = await getActiveTenantMembership(companyId, tenantId);
      if (!company || company.userType !== "company") return fail("Associated company is not active in this studio.", 403);
      companyName = company.companyName ?? companyName;
    }

    if (action === "list" || action === "coaches") {
      if (text(body.scopeId) !== actor.id) return fail("Forbidden.", 403);
      if (action === "coaches" && membership.userType !== "company") return fail("Forbidden.", 403);
      let q = admin.from("tenant_memberships").select(`${membershipFields},users!tenant_memberships_user_id_fkey(${fields})`)
        .eq("tenant_id", tenantId);
      if (action === "coaches") q = q.eq("user_type", "professional").eq("status", "active");
      else if (membership.userType === "company") q = q.eq("associated_company_id", actor.id);
      else q = q.eq("associated_professional_id", actor.id).eq("user_type", "individual");
      const result = await q;
      if (result.error) throw result.error;
      const users: Record<string, unknown>[] = (result.data ?? []).flatMap((raw: Record<string, unknown>) => {
        const row = raw as unknown as Membership & { users: Profile | null };
        if (!row.users || row.users.user_type === "superadmin") return [];
        if (action === "coaches" && row.associated_company_id && row.associated_company_id !== actor.id) return [];
        if (action === "list" && row.user_type !== "professional" && row.user_type !== "individual") return [];
        return [managedUser(row.users, row)];
      });
      if (action === "list") {
        let invitations = admin.from("invitations").select("*").eq("tenant_id", tenantId).eq("status", "pending");
        invitations = membership.userType === "company"
          ? invitations.eq("associated_company_id", actor.id)
          : invitations.eq("associated_professional_id", actor.id);
        const pending = await invitations;
        if (pending.error) throw pending.error;
        users.push(...(pending.data ?? []).map(pendingUser));
      }
      return NextResponse.json({ users });
    }
    if (action !== "lookup" && action !== "create") return fail("Invalid action.", 400);
    const target = text(body.targetUserType);
    if (target !== "professional" && target !== "individual") return fail("Invalid user type.", 400);
    if (membership.userType === "professional" && target !== "individual") return fail("Professionals can only manage individuals.", 403);

    let professionalId: string | null = membership.userType === "professional" ? actor.id : null;
    const coachId = text(body.coachProfessionalId);
    if (membership.userType === "company" && target === "individual" && coachId) {
      const coach = await getActiveTenantMembership(coachId, tenantId);
      if (!coach || coach.userType !== "professional" ||
          (coach.associatedCompanyId && coach.associatedCompanyId !== actor.id)) {
        return fail("Selected professional is not available in this studio.", 400);
      }
      professionalId = coachId;
    }
    const normalizedPhone = normalizePhoneE164(body.phoneE164);
    if (action === "lookup") {
      const lookupEmail = text(body.email).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lookupEmail)) return fail("A valid email is required.", 400);
      const result = await admin.from("users").select(fields).eq("email", lookupEmail).limit(2);
      if (result.error) throw result.error;
      if (result.data?.length !== 1) return NextResponse.json({ found: false });
      const profile = result.data[0] as Profile;
      const found = await getActiveTenantMembership(profile.id, tenantId);
      if (!found || found.userType !== target || profile.user_type === "superadmin" ||
          (membership.userType === "company" && found.associatedCompanyId !== actor.id) ||
          (membership.userType === "professional" && found.associatedProfessionalId !== actor.id)) {
        return NextResponse.json({ found: false });
      }
      return NextResponse.json({ found: true, user: managedUser(profile, {
        user_id: profile.id, tenant_id: tenantId, user_type: found.userType, status: "active",
        associated_company_id: found.associatedCompanyId, associated_professional_id: found.associatedProfessionalId,
        company_name: found.companyName,
      }) });
    }

    const email = text(body.email).toLowerCase();
    const firstName = text(body.firstName);
    const lastName = text(body.lastName);
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail("A valid email is required.", 400);
    const skipExisting = body.skipExisting === true;
    if (skipExisting && (!firstName || !lastName || !normalizedPhone)) {
      return fail("First name, last name, and phone number are required.", 400);
    }
    if (skipExisting) {
      const existingEmail = await admin.from("users").select("id").eq("email", email).limit(1);
      if (existingEmail.error) throw existingEmail.error;
      if (existingEmail.data?.length) {
        return NextResponse.json({ operation: "skipped", reason: "already-exists" });
      }

      const existingPhone = await admin.from("users").select("id").eq("phone_e164", normalizedPhone).limit(1);
      if (existingPhone.error) throw existingPhone.error;
      if (existingPhone.data?.length) {
        return NextResponse.json({ operation: "skipped", reason: "already-exists" });
      }

      const pendingInvitation = await admin.from("invitations").select("id")
        .eq("tenant_id", tenantId).eq("email", email).eq("status", "pending").limit(1);
      if (pendingInvitation.error) throw pendingInvitation.error;
      if (pendingInvitation.data?.length) {
        return NextResponse.json({ operation: "skipped", reason: "already-exists" });
      }
    }

    const existing = await admin.from("users").select(fields).eq("email", email).maybeSingle();
    if (existing.error) throw existing.error;
    const profile = existing.data as Profile | null;
    if (skipExisting && profile) {
      return NextResponse.json({ operation: "skipped", reason: "already-exists" });
    }
    if (profile?.user_type === "superadmin") {
      return fail("This account cannot be managed.", 409);
    }
    if (profile) {
      const result = await admin.from("tenant_memberships").select(membershipFields)
        .eq("user_id", profile.id).eq("tenant_id", tenantId).maybeSingle();
      if (result.error) throw result.error;
      const found = result.data as Membership | null;
      if (found) {
        if (found.status !== "active" || found.user_type !== target) return fail("This studio membership cannot be associated.", 409);
        if ((found.associated_company_id && found.associated_company_id !== companyId) ||
            (professionalId && found.associated_professional_id && found.associated_professional_id !== professionalId)) {
          return fail("This user is already associated with another manager.", 409);
        }
        if (membership.userType === "company" && found.associated_professional_id) {
          const currentProfessional = await getActiveTenantMembership(found.associated_professional_id, tenantId);
          if (!currentProfessional || currentProfessional.userType !== "professional" ||
              (currentProfessional.associatedCompanyId && currentProfessional.associatedCompanyId !== actor.id)) {
            return fail("This user is already associated with another manager.", 409);
          }
        }
        const update = {
          associated_company_id: companyId ?? found.associated_company_id,
          associated_professional_id: professionalId ?? found.associated_professional_id,
          company_name: companyName || found.company_name,
        };
        let changeQuery = admin.from("tenant_memberships").update(update)
          .eq("user_id", profile.id).eq("tenant_id", tenantId).eq("status", "active")
          .eq("user_type", target);
        changeQuery = found.associated_company_id
          ? changeQuery.eq("associated_company_id", found.associated_company_id)
          : changeQuery.is("associated_company_id", null);
        changeQuery = found.associated_professional_id
          ? changeQuery.eq("associated_professional_id", found.associated_professional_id)
          : changeQuery.is("associated_professional_id", null);
        const changed = await changeQuery.select(membershipFields).maybeSingle();
        if (changed.error) throw changed.error;
        if (!changed.data) return fail("The membership changed. Please try again.", 409);
        return NextResponse.json({ operation: "associated", deliveryStatus: "not_sent", user: managedUser(profile, changed.data as Membership) });
      }
    }

    if (!firstName || !lastName) return fail("First name and last name are required.", 400);
    const pending = await admin.from("invitations").select("*").eq("tenant_id", tenantId)
      .eq("email", email).eq("status", "pending").limit(1).maybeSingle();
    if (pending.error) throw pending.error;
    if (pending.data) {
      if (skipExisting) {
        return NextResponse.json({ operation: "skipped", reason: "already-exists" });
      }
      const inv = pending.data;
      if (inv.user_type !== target || inv.associated_company_id !== companyId ||
          inv.associated_professional_id !== professionalId) {
        return fail("A pending invitation already exists in this studio.", 409);
      }
      return NextResponse.json({ operation: "associated", deliveryStatus: "not_sent", user: pendingUser(inv) });
    }
    const inserted = await admin.from("invitations").insert({
      tenant_id: tenantId, email, first_name: firstName, last_name: lastName,
      full_name: `${firstName} ${lastName}`, phone_e164: normalizedPhone || null,
      user_type: target, status: "pending", associated_company_id: companyId,
      associated_professional_id: professionalId, company_name: companyName,
      created_by_user_id: actor.id, created_by_role: membership.userType,
    }).select("*").single();
    if (inserted.error) throw inserted.error;
    let deliveryStatus: InvitationDeliveryStatus = "failed";
    try { deliveryStatus = await welcome(tenantId, `${firstName} ${lastName}`, email); }
    catch { console.error("[users/create-scoped] invitation email failed", { requestId }); }
    return NextResponse.json({ operation: "created", deliveryStatus, user: pendingUser(inserted.data) });
  } catch {
    console.error("[users/create-scoped] request failed", { requestId });
    return fail("Unable to process the managed user request.", 500);
  }
}
