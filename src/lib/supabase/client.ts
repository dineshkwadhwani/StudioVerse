import { createBrowserClient } from "@supabase/ssr";
import { resolveTenantForLocation } from "@/lib/tenant/routing";

export function createSupabaseBrowserClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    throw new Error("Supabase public environment variables are not configured.");
  }

  return createBrowserClient(url, anonKey, {
    global: {
      fetch: (input, init) => {
        const headers = new Headers(input instanceof Request ? input.headers : undefined);
        new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
        if (typeof window !== "undefined") {
          const tenant = resolveTenantForLocation(window.location.pathname, window.location.hostname);
          if (tenant) headers.set("X-Studio-Id", tenant.id);
        }
        return globalThis.fetch(input, { ...init, headers });
      },
    },
  });
}
