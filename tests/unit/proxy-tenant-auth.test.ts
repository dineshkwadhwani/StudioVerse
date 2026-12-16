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
