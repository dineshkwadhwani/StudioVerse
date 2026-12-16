import { auth } from "@/lib/auth/client";


export type DirectSuperadminStatus = "active" | "inactive";

export type AdminUserRow = {
  id: string;
  full_name: string;
  email: string;
  phone_e164: string | null;
  user_type: "superadmin" | "company" | "professional" | "individual";
  status: DirectSuperadminStatus;
  tenant_id: string;
  company_name: string | null;
  updated_at: string;
};

export type AdminMembershipRow = {
  user_id: string;
  tenant_id: string;
  user_type: "company" | "professional" | "individual";
  status: DirectSuperadminStatus;
  company_name: string | null;
  associated_company_id: string | null;
  associated_professional_id: string | null;
  updated_at: string;
};

export function mapAdminMembershipDirectory(directory: { users: AdminUserRow[]; memberships: AdminMembershipRow[] }) {
  const profiles = new Map(directory.users.map((user) => [user.id, user]));
  const members = directory.memberships.flatMap((membership) => {
    const user = profiles.get(membership.user_id);
    if (!user || user.user_type === "superadmin") return [];
    return [{
      id: user.id, fullName: user.full_name ?? "", email: user.email ?? "",
      phoneE164: user.phone_e164 ?? "", userType: membership.user_type,
      status: membership.status, tenantId: membership.tenant_id,
      companyName: membership.company_name ?? "", associatedCompanyId: membership.associated_company_id,
      associatedProfessionalId: membership.associated_professional_id,
      userUpdatedAt: user.updated_at, membershipUpdatedAt: membership.updated_at,
    }];
  });
  return [
    ...members,
    ...directory.users.filter((user) => user.user_type === "superadmin").map((user) => ({
      id: user.id, fullName: user.full_name ?? "", email: user.email ?? "",
      phoneE164: user.phone_e164 ?? "", userType: user.user_type,
      status: user.status, tenantId: "platform", companyName: "",
      userUpdatedAt: user.updated_at,
    })),
  ];
}

async function adminMembershipRequest(method: "GET" | "POST", input?: unknown) {
  if (!auth.currentUser) throw new Error("You must be signed in.");
  const token = await auth.currentUser.getIdToken();
  const response = await fetch("/api/admin/users/memberships", {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    ...(input ? { body: JSON.stringify(input) } : {}),
  });
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "Could not load users.");
  return payload;
}

export async function listAdminUserMemberships(): Promise<{ users: AdminUserRow[]; memberships: AdminMembershipRow[] }> {
  const result = await adminMembershipRequest("GET");
  if (!Array.isArray(result.users) || !Array.isArray(result.memberships)) throw new Error("Could not load users.");
  return { users: result.users as AdminUserRow[], memberships: result.memberships as AdminMembershipRow[] };
}

export async function updateAdminUserMembership(input: {
  userId: string;
  tenantId: string;
  userType: AdminUserRow["user_type"];
  status: DirectSuperadminStatus;
  fullName: string | null;
  phone: string | null;
  companyName: string;
  associatedCompanyId: string | null;
  associatedProfessionalId: string | null;
  userUpdatedAt: string;
  membershipUpdatedAt: string | null;
}): Promise<void> {
  await adminMembershipRequest("POST", input);
}

export async function createSuperadminUser(input: {
  fullName: string;
  email: string;
  phoneE164: string;
  status: DirectSuperadminStatus;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error("You must be signed in.");
  }

  const idToken = await currentUser.getIdToken();
  const response = await fetch("/api/admin/users/create-superadmin", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      fullName: input.fullName,
      email: input.email,
      phoneE164: input.phoneE164,
      status: input.status,
    }),
  });

  const payload = (await response.json()) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(typeof payload.error === "string" ? payload.error : "Failed to create superadmin.");
  }
}