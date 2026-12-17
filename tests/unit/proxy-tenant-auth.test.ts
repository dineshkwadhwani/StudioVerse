import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  profile: vi.fn(),
  membership: vi.fn(),
  filters: [] as Array<[string, unknown]>,
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getUser: mocks.getUser },
    from: (table: string) => ({
      select: () => ({
        eq: (field: string, value: unknown) => {
          mocks.filters.push([field, value]);
          const chain = {
            eq: (nestedField: string, nestedValue: unknown) => {
              mocks.filters.push([nestedField, nestedValue]);
              return chain;
            },
            maybeSingle: table === "users" ? mocks.profile : mocks.membership,
          };
          return chain;
        },
      }),
    }),
  }),
}));

import { proxy } from "@/proxy";

describe("studio route authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.invalid");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-key");
    mocks.getUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
    mocks.filters.length = 0;
    mocks.profile.mockResolvedValue({ data: { user_type: "professional", status: "active" }, error: null });
    mocks.membership.mockResolvedValue({ data: null, error: null });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("redirects a user who belongs to another studio", async () => {
    const response = await proxy(new NextRequest("http://localhost:3000/training-studio/dashboard"));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost:3000/training-studio/auth");
  });

  it("allows an active membership in the requested tenant", async () => {
    mocks.membership.mockResolvedValue({ data: { user_type: "individual", status: "active" }, error: null });
    const response = await proxy(new NextRequest("http://localhost:3000/training-studio/dashboard"));
    expect(response.status).toBe(200);
    expect(mocks.filters).toContainEqual(["tenant_id", "training-studio"]);
  });

  it("uses the current membership role for route restrictions", async () => {
    mocks.membership.mockResolvedValue({ data: { user_type: "individual", status: "active" }, error: null });
    const response = await proxy(new NextRequest("http://localhost:3000/training-studio/manage-users"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost:3000/training-studio/dashboard");
  });

  it("allows a superadmin without a membership", async () => {
    mocks.profile.mockResolvedValue({ data: { user_type: "superadmin", status: "active" }, error: null });
    const response = await proxy(new NextRequest("http://localhost:3000/training-studio/dashboard"));
    expect(response.status).toBe(200);
    expect(mocks.membership).not.toHaveBeenCalled();
  });

  it("denies inactive superadmins", async () => {
    mocks.profile.mockResolvedValue({
      data: { user_type: "superadmin", tenant_id: "platform", status: "inactive" },
    });

    const response = await proxy(new NextRequest("http://localhost:3000/training-studio/dashboard"));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost:3000/training-studio/auth");
  });

  it("accepts an active membership when the original studio is inactive", async () => {
    mocks.profile.mockResolvedValue({ data: { user_type: "professional", status: "inactive" }, error: null });
    mocks.membership.mockResolvedValue({ data: { user_type: "individual", status: "active" }, error: null });
    expect((await proxy(new NextRequest("http://localhost:3000/training-studio/dashboard"))).status).toBe(200);
  });

  it("denies inactive memberships", async () => {
    mocks.membership.mockResolvedValue({ data: { user_type: "professional", status: "inactive" }, error: null });
    const response = await proxy(new NextRequest("http://localhost:3000/training-studio/dashboard"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost:3000/training-studio/auth");
  });
});

describe("Training Studio domain routing", () => {
  function request(host: string, path: string) {
    return new NextRequest(`https://${host}${path}`, { headers: { host } });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.filters.length = 0;
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.invalid");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-key");
    mocks.getUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
    mocks.profile.mockResolvedValue({ data: { user_type: "professional", status: "active" }, error: null });
    mocks.membership.mockResolvedValue({ data: null, error: null });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(["trainingstudio.in", "www.trainingstudio.in"])("rewrites the %s homepage without redirecting", async (host) => {
    const response = await proxy(request(host, "/?source=test"));
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-rewrite")).toBe(`https://${host}/training-studio?source=test`);
  });

  it("rewrites deep links on the same host and preserves query strings", async () => {
    const response = await proxy(request("trainingstudio.in", "/programs?category=training"));
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-rewrite")).toBe("https://trainingstudio.in/training-studio/programs?category=training");
  });

  it("does not rewrite an already prefixed path", async () => {
    const response = await proxy(request("trainingstudio.in", "/training-studio/programs"));
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("does not map unrelated domains or subdomains", async () => {
    for (const host of ["preview.trainingstudio.in", "www.thestudioverse.in"]) {
      const response = await proxy(request(host, "/"));
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("x-middleware-rewrite")).toBeNull();
    }
  });

  it("keeps the existing hyphenated domain mapping", async () => {
    const response = await proxy(request("training-studio.in", "/"));
    expect(response.headers.get("x-middleware-rewrite")).toBe("https://training-studio.in/training-studio");
  });

  it("enforces protected-route authentication on the studio domain", async () => {
    const response = await proxy(request("trainingstudio.in", "/dashboard"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://trainingstudio.in/training-studio/auth");
  });

  it("allows an active Training Studio member on a protected route", async () => {
    mocks.membership.mockResolvedValue({ data: { user_type: "individual", status: "active" }, error: null });
    const response = await proxy(request("trainingstudio.in", "/dashboard"));
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-rewrite")).toBe("https://trainingstudio.in/training-studio/dashboard");
    expect(mocks.filters).toContainEqual(["tenant_id", "training-studio"]);
  });

  it.each(["/api/bot/chat", "/_next/static/file.js", "/admin"])(
    "preserves existing non-page handling for %s",
    async (path) => {
      const response = await proxy(request("trainingstudio.in", path));
      expect(response.headers.get("location")).toBeNull();
    },
  );
});
