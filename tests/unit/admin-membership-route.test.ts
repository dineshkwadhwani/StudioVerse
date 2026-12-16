import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  user: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } as { id: string } | null,
  actor: { user_type: "superadmin", status: "active" } as Record<string, string> | null,
  rpc: vi.fn(),
  lists: {} as Record<string, Record<string, unknown>[]>,
}));
vi.mock("@/lib/auth/server", () => ({ requireAuthUser: async () => state.user }));
vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => ({
    from: (table: string) => {
      const builder = {
        select: () => builder,
        eq: () => builder,
        order: () => builder,
        range: async (start: number, end: number) => ({ data: (state.lists[table] ?? []).slice(start, end + 1), error: null }),
        maybeSingle: async () => ({ data: state.actor, error: null }),
      };
      return builder;
    },
    rpc: state.rpc,
  }),
}));

import { GET, POST } from "@/app/api/admin/users/memberships/route";

const input = {
  userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  tenantId: "training-studio", userType: "individual", status: "active",
  fullName: "A user", phone: "", companyName: "",
  associatedCompanyId: null, associatedProfessionalId: null,
  userUpdatedAt: "2026-01-01T00:00:00.123456Z",
  membershipUpdatedAt: "2026-01-01T00:00:00.123456Z",
};
const request = (body: object) => new NextRequest("http://localhost/api/admin/users/memberships", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});

describe("admin membership updates", () => {
  beforeEach(() => {
    state.user = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
    state.actor = { user_type: "superadmin", status: "active" };
    state.rpc.mockReset();
    state.rpc.mockResolvedValue({ error: null });
    state.lists = {};
  });

  it("passes the verified actor and explicit studio, preserving version precision", async () => {
    expect((await POST(request({ ...input, actorId: "forged", email: "attacker@example.invalid" }))).status).toBe(200);
    expect(state.rpc).toHaveBeenCalledWith("admin_update_user_membership", expect.objectContaining({
      p_actor_id: state.user?.id, p_user_id: input.userId, p_tenant_id: "training-studio",
      p_expected_user_updated_at: input.userUpdatedAt, p_expected_membership_updated_at: input.membershipUpdatedAt,
    }));
    expect(state.rpc.mock.calls[0][1]).not.toHaveProperty("p_email");
  });

  it("lists all studio memberships rather than relying on legacy home-studio fields", async () => {
    state.lists.users = [{ id: input.userId, tenant_id: "coaching-studio" }];
    state.lists.tenant_memberships = Array.from({ length: 1001 }, (_, index) => ({
      user_id: input.userId, tenant_id: index === 1000 ? "training-studio" : `studio-${index}`,
    }));
    const response = await GET(new NextRequest("http://localhost/api/admin/users/memberships"));
    const result = await response.json();
    expect(result.users).toHaveLength(1);
    expect(result.memberships).toHaveLength(1001);
    expect(result.memberships[1000].tenant_id).toBe("training-studio");
  });

  it.each([
    ["anonymous", null, null],
    ["non-superadmin", { id: "a" }, { user_type: "company", status: "active" }],
    ["inactive superadmin", { id: "a" }, { user_type: "superadmin", status: "inactive" }],
  ])("rejects %s", async (_label, user, actor) => {
    state.user = user;
    state.actor = actor;
    expect((await POST(request(input))).status).toBe(403);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it.each([
    { ...input, userType: "superadmin" },
    { ...input, tenantId: "platform" },
    { ...input, membershipUpdatedAt: null },
    { ...input, associatedCompanyId: "not-a-uuid" },
    { ...input, fullName: { value: "invalid" } },
  ])("rejects invalid roles, scope, versions, and associations", async (body) => {
    expect((await POST(request(body))).status).toBe(400);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it("returns a generic conflict without leaking database errors", async () => {
    const logger = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      state.rpc.mockResolvedValue({ error: { code: "40001", message: "private details" } });
      const response = await POST(request(input));
      expect(response.status).toBe(409);
      expect(JSON.stringify(await response.json())).not.toContain("private details");
    } finally {
      logger.mockRestore();
    }
  });
});
