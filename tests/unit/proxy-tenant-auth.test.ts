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

describe("Training Studio domain redirects", () => {
  function request(host: string, path: string) {
    return new NextRequest(`https://${host}${path}`, { headers: { host } });
  }

  it.each(["trainingstudio.in", "www.trainingstudio.in"])("redirects the %s homepage", async (host) => {
    const response = await proxy(request(host, "/?source=test"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://www.thestudioverse.in/training-studio?source=test");
  });

  it.each(["/programs?category=training", "/training-studio/programs?category=training"])(
    "preserves the path and query for %s without duplicating the tenant prefix",
    async (path) => {
      const response = await proxy(request("trainingstudio.in", path));
      expect(response.headers.get("location")).toBe("https://www.thestudioverse.in/training-studio/programs?category=training");
    },
  );

  it("does not redirect other domains or subdomains", async () => {
    for (const host of ["preview.trainingstudio.in", "www.thestudioverse.in", "training-studio.in"]) {
      const response = await proxy(request(host, "/"));
      expect(response.headers.get("location")).toBeNull();
    }
  });

  it.each(["/api/bot/chat", "/_next/static/file.js", "/admin"])(
    "preserves existing non-page handling for %s",
    async (path) => {
      const response = await proxy(request("trainingstudio.in", path));
      expect(response.headers.get("location")).toBeNull();
    },
  );
});
