export const STUDIO_ROLES = ["company", "professional", "individual", "superadmin"] as const;
export type StudioRole = (typeof STUDIO_ROLES)[number];

export const REGISTERABLE_ROLES = ["company", "professional", "individual"] as const;
export type RegisterableRole = (typeof REGISTERABLE_ROLES)[number];

export function isStudioRole(value: unknown): value is StudioRole {
  return typeof value === "string" && (STUDIO_ROLES as readonly string[]).includes(value);
}

export function isRegisterableRole(value: unknown): value is RegisterableRole {
  return typeof value === "string" && (REGISTERABLE_ROLES as readonly string[]).includes(value);
}

// Minimal profile returned to the browser after sign-in.
export type SessionProfile = {
  id: string;
  tenantId: string;
  role: StudioRole;
  name: string;
  email: string;
  phone: string;
  associatedCompanyId?: string;
  associatedProfessionalId?: string;
};

export type SessionBootstrapResult =
  | { status: "ok"; profile: SessionProfile; claimed: boolean }
  | { status: "no-profile" };
