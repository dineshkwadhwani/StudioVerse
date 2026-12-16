import { createServerClient } from "@supabase/ssr";
import type { NextRequest, NextResponse } from "next/server";
import { isRegisterableRole, type StudioRole } from "@/lib/auth/types";

type CookieToSet = Parameters<NextResponse["cookies"]["set"]>;

export type ProxyAuth = {
  role: StudioRole | null;
  // Copies any refreshed session cookies onto the response the proxy ends up returning.
  applyCookies: <T extends NextResponse>(response: T) => T;
};

// Verifies the session with Supabase Auth (not by trusting client-set cookies) and resolves the user's role.
export async function resolveProxyAuth(request: NextRequest, tenantId: string): Promise<ProxyAuth> {
  const pending: CookieToSet[] = [];

  const applyCookies = <T extends NextResponse>(response: T): T => {
    pending.forEach(([name, value, options]) => response.cookies.set(name as string, value as string, options));
    return response;
  };

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return { role: null, applyCookies };

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookiesToSet) => {
        cookiesToSet.forEach(({ name, value, options }) => pending.push([name, value, options]));
      },
    },
  });

  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return { role: null, applyCookies };

  const { data: row, error: profileError } = await supabase.from("users").select("user_type, tenant_id, status").eq("id", data.user.id).maybeSingle();
  if (profileError) console.error("[proxy] profile lookup failed", profileError.message);
  if (profileError || !row) return { role: null, applyCookies };
  if (row.user_type === "superadmin") {
    return { role: row.status === "active" ? "superadmin" : null, applyCookies };
  }
  const { data: membership, error: membershipError } = await supabase.from("tenant_memberships")
    .select("user_type, status").eq("user_id", data.user.id).eq("tenant_id", tenantId).maybeSingle();
  if (membershipError) console.error("[proxy] membership lookup failed", membershipError.message);
  const role = !membershipError && membership?.status === "active" && isRegisterableRole(membership.user_type)
    ? membership.user_type : null;
  return { role, applyCookies };
}
