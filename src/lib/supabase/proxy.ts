import { createServerClient } from "@supabase/ssr";
import type { NextRequest, NextResponse } from "next/server";
import { isStudioRole, type StudioRole } from "@/lib/auth/types";

type CookieToSet = Parameters<NextResponse["cookies"]["set"]>;

export type ProxyAuth = {
  role: StudioRole | null;
  // Copies any refreshed session cookies onto the response the proxy ends up returning.
  applyCookies: <T extends NextResponse>(response: T) => T;
};

// Verifies the session with Supabase Auth (not by trusting client-set cookies) and resolves the user's role.
export async function resolveProxyAuth(request: NextRequest): Promise<ProxyAuth> {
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

  const { data: row } = await supabase.from("users").select("user_type").eq("id", data.user.id).maybeSingle();
  const role = isStudioRole(row?.user_type) ? row.user_type : null;
  return { role, applyCookies };
}
