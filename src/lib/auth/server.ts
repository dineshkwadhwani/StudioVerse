import "server-only";
import type { NextRequest } from "next/server";
import type { User } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import type { SessionProfile, StudioRole } from "@/lib/auth/types";

// Verified user from the session cookie (validated against Supabase Auth, not just decoded).
export async function getSessionUser(): Promise<User | null> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  return error ? null : data.user;
}

// Verified user from an `Authorization: Bearer <access token>` header, or the session cookie as fallback.
export async function requireAuthUser(request: NextRequest): Promise<User | null> {
  const header = request.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (token) {
    const { data, error } = await getSupabaseAdmin().auth.getUser(token);
    return error ? null : data.user;
  }
  return getSessionUser();
}

type UserRow = {
  id: string;
  tenant_id: string;
  user_type: StudioRole;
  full_name: string | null;
  email: string;
  phone_e164: string | null;
  associated_company_id?: string | null;
  associated_professional_id?: string | null;
};

export function toSessionProfile(row: UserRow): SessionProfile {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    role: row.user_type,
    name: row.full_name?.trim() || "User",
    email: row.email,
    phone: row.phone_e164 ?? "",
    associatedCompanyId: row.associated_company_id ?? undefined,
    associatedProfessionalId: row.associated_professional_id ?? undefined,
  };
}
