import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { isRegisterableRole, type RegisterableRole } from "@/lib/auth/types";

export type ActiveTenantMembership = {
  userType: RegisterableRole;
  associatedCompanyId: string | null;
  associatedProfessionalId: string | null;
  companyName: string | null;
};

export async function getActiveTenantMembership(userId: string, tenantId: string): Promise<ActiveTenantMembership | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("tenant_memberships")
    .select("user_type,status,associated_company_id,associated_professional_id,company_name")
    .eq("user_id", userId)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) {
    console.error("[tenant-membership] lookup failed", error.message);
    throw new Error("Could not verify studio membership.");
  }
  if (!data || data.status !== "active") return null;
  if (!isRegisterableRole(data.user_type)) {
    throw new Error("Invalid studio membership role.");
  }
  return {
    userType: data.user_type,
    associatedCompanyId: data.associated_company_id,
    associatedProfessionalId: data.associated_professional_id,
    companyName: data.company_name,
  };
}
