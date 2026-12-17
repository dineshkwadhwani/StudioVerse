import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createBrowserClient: vi.fn() }));
vi.mock("@supabase/ssr", () => ({ createBrowserClient: mocks.createBrowserClient }));

import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { resolveTenantForLocation } from "@/lib/tenant/routing";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  mocks.createBrowserClient.mockReset();
});

describe("studio request context", () => {
  it("uses the path on localhost and the domain for a studio-hosted path", () => {
    expect(resolveTenantForLocation("/training-studio/dashboard", "localhost")?.id).toBe("training-studio");
    expect(resolveTenantForLocation("/dashboard", "training-studio.in")?.id).toBe("training-studio");
    expect(resolveTenantForLocation("/dashboard", "trainingstudio.in")?.id).toBe("training-studio");
    expect(resolveTenantForLocation("/dashboard", "www.trainingstudio.in")?.id).toBe("training-studio");
    expect(resolveTenantForLocation("/coaching-studio/dashboard", "training-studio.in")?.id).toBe("coaching-studio");
  });

  it("adds the current studio to Supabase requests while preserving existing headers", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.invalid");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    vi.stubGlobal("window", { location: { pathname: "/training-studio/dashboard", hostname: "localhost" } });
    const fetch = vi.fn().mockResolvedValue(new Response());
    vi.stubGlobal("fetch", fetch);
    createSupabaseBrowserClient();
    const options = mocks.createBrowserClient.mock.calls[0][2];
    await options.global.fetch("https://example.invalid/rest/v1/users", { headers: { authorization: "Bearer token" } });
    const headers = fetch.mock.calls[0][1].headers as Headers;
    expect(headers.get("x-studio-id")).toBe("training-studio");
    expect(headers.get("authorization")).toBe("Bearer token");
    window.location.pathname = "/coaching-studio/dashboard";
    await options.global.fetch("https://example.invalid/rest/v1/users", { headers: {} });
    expect((fetch.mock.calls[1][1].headers as Headers).get("x-studio-id")).toBe("coaching-studio");
    window.location.pathname = "/";
    window.location.hostname = "trainingstudio.in";
    await options.global.fetch("https://example.invalid/rest/v1/users", { headers: {} });
    expect((fetch.mock.calls[2][1].headers as Headers).get("x-studio-id")).toBe("training-studio");
  });
});
