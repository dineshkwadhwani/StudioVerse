import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  actor: { id: "company-1" } as { id: string } | null,
  duplicate: "email" as "email" | "phone" | "invitation" | "none",
  inserts: vi.fn(),
  queried: vi.fn(),
  targetCompanyId: "company-1",
}));

vi.mock("@/lib/auth/server", () => ({
  requireAuthUser: async () => state.actor,
}));
vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => ({
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      const result = () => {
        if (table === "users" && filters.id === "company-1") {
          return {
            data: {
              id: "company-1",
              email: "company@example.com",
              full_name: "Example Company",
              first_name: "Example",
              last_name: "Company",
              phone_e164: null,
              user_type: "company",
              status: "active",
            },
            error: null,
          };
        }
        if (table === "users" && filters.email === "jane@example.com" && state.duplicate === "email") {
          return { data: [{
            id: "existing-user", email: "jane@example.com", full_name: "Jane Doe",
            first_name: "Jane", last_name: "Doe", phone_e164: null,
            user_type: "individual", status: "active",
          }], error: null };
        }
        if (table === "users" && filters.phone_e164 === "+919876543210" && state.duplicate === "phone") {
          return { data: [{ id: "existing-user" }], error: null };
        }
        if (table === "invitations" && filters.email === "jane@example.com" && state.duplicate === "invitation") {
          return { data: [{ id: "existing-invitation" }], error: null };
        }
        return { data: [], error: null };
      };
      const builder = {
        select: () => builder,
        eq: (field: string, value: unknown) => {
          state.queried(table, field, value);
          filters[field] = value;
          return builder;
        },
        limit: () => builder,
        maybeSingle: async () => {
          const value = result();
          return { data: Array.isArray(value.data) ? value.data[0] ?? null : value.data, error: value.error };
        },
        insert: (values: unknown) => {
          state.inserts(table, values);
          return builder;
        },
        then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
          Promise.resolve(result()).then(resolve, reject),
      };
      return builder;
    },
  }),
}));
vi.mock("@/server/tenant-membership", () => ({
  getActiveTenantMembership: async (id: string) => ({
    userType: id === "company-1" ? "company" : "individual",
    associatedCompanyId: id === "company-1" ? null : state.targetCompanyId,
    associatedProfessionalId: null,
    companyName: "Example Company",
  }),
}));
vi.mock("@/tenants", () => ({
  getTenantConfigById: (tenantId: string) => tenantId === "training-studio" ? {} : null,
}));

import { POST } from "@/app/api/users/create-scoped/route";

function request(overrides: Record<string, unknown> = {}) {
  return new NextRequest("http://localhost/api/users/create-scoped", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "create",
      tenantId: "training-studio",
      targetUserType: "individual",
      firstName: "Jane",
      lastName: "Doe",
      email: "jane@example.com",
      phoneE164: "9876543210",
      skipExisting: true,
      ...overrides,
    }),
  });
}

describe("managed-user bulk duplicate checks", () => {
  beforeEach(() => {
    state.actor = { id: "company-1" };
    state.duplicate = "email";
    state.inserts.mockReset();
    state.queried.mockReset();
    state.targetCompanyId = "company-1";
  });

  it.each(["email", "phone", "invitation"] as const)(
    "skips an existing %s without creating an invitation",
    async (duplicate) => {
    state.duplicate = duplicate;

    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ operation: "skipped" });
    expect(state.inserts).not.toHaveBeenCalled();
    },
  );

  it("finds users by normalized email even when they have no phone", async () => {
    const response = await POST(request({ action: "lookup", email: " Jane@Example.com ", phoneE164: "" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      found: true, user: { id: "existing-user", email: "jane@example.com", phoneE164: "" },
    });
    expect(state.queried).toHaveBeenCalledWith("users", "email", "jane@example.com");
  });

  it("does not expose email matches outside the manager scope", async () => {
    state.targetCompanyId = "another-company";
    const response = await POST(request({ action: "lookup" }));
    expect(await response.json()).toEqual({ found: false });
  });

  it("rejects an invalid lookup email", async () => {
    const response = await POST(request({ action: "lookup", email: "invalid" }));
    expect(response.status).toBe(400);
    expect(state.inserts).not.toHaveBeenCalled();
  });
});
