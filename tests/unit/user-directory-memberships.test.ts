import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  user: { id: "actor" } as { id: string } | null,
  actor: { userType: "company" } as { userType: string } | null,
  config: { enabled: true, company: true, individual: true, professional: true } as Record<string, boolean>,
  rows: [] as Record<string, unknown>[],
}));
vi.mock("@/lib/auth/server", () => ({ requireAuthUser: async () => state.user }));
vi.mock("@/server/tenant-membership", () => ({ getActiveTenantMembership: async () => state.actor }));
vi.mock("@/tenants", () => ({ getTenantConfigById: (id: string) => id === "training-studio" ? { id } : null }));
vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => ({
    from(table: string) {
      const filters: Array<(row: Record<string, unknown>) => boolean> = [];
      const builder = {
        select: () => builder,
        eq: (key: string, value: unknown) => { filters.push((row) => row[key] === value); return builder; },
        neq: (key: string, value: unknown) => { filters.push((row) => row[key] !== value); return builder; },
        is: (key: string, value: unknown) => { filters.push((row) => row[key] === value); return builder; },
        order: () => builder,
        maybeSingle: async () => ({ data: { search_config: state.config }, error: null }),
        range: async (start: number, end: number) => ({
          data: table === "tenant_memberships" ? state.rows.filter((row) => filters.every((filter) => filter(row))).slice(start, end + 1) : [],
          error: null,
        }),
      };
      return builder;
    },
  }),
}));

import { POST } from "@/app/api/users/directory/route";
const request = (body: object) => new NextRequest("http://localhost/api/users/directory", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});
const search = { tenantId: "training-studio", queryString: "leadership", targetUserType: "professional" };
const member = {
  user_id: "secondary", tenant_id: "training-studio", status: "active", user_type: "professional",
  associated_company_id: null, associated_professional_id: null,
  users: { user_type: "individual", full_name: "Secondary", email: "secondary@example.invalid",
    profile_photo_url: null, professional_headline: "Leadership coach", bio: "Mentor",
    data: { professionalHeadline: "Stale", expertiseAreas: ["Leadership"] } },
};

beforeEach(() => {
  state.user = { id: "actor" };
  state.actor = { userType: "company" };
  state.config = { enabled: true, company: true, individual: true, professional: true };
  state.rows = [{ ...member }];
});

describe("studio directory", () => {
  it("uses active selected-studio role and returns matching shared-profile fields", async () => {
    const response = await POST(request(search));
    expect(await response.json()).toMatchObject({
      users: [{ id: "secondary", userType: "professional", professionalHeadline: "Leadership coach", bio: "Mentor" }],
    });
  });

  it("falls back to legacy profile JSON when typed fields are absent", async () => {
    state.rows = [{ ...member, users: { ...member.users, professional_headline: null, bio: null,
      data: { professionalHeadline: "Leadership mentor", bio: "Legacy bio" } } }];
    const body = await (await POST(request(search))).json();
    expect(body.users).toMatchObject([{ professionalHeadline: "Leadership mentor", bio: "Legacy bio" }]);
  });

  describe("assignment contact lookup", () => {
    const contact = { tenantId: "training-studio", mode: "assignment-contact", queryString: "SECONDARY@example.invalid" };
    beforeEach(() => {
      state.config.enabled = false;
      state.rows = [
        { ...member, users: { ...member.users, phone_e164: "+91 98765 43210", first_name: null, last_name: null } },
        { ...member, user_id: "inactive", status: "inactive" },
        { ...member, user_id: "other", tenant_id: "coaching-studio" },
      ];
    });

    it("finds a secondary active membership by exact email even when general search is disabled", async () => {
      const body = await (await POST(request(contact))).json();
      expect(body.users).toEqual([{
        id: "secondary", userId: "secondary", tenantId: "training-studio", userType: "professional",
        fullName: "Secondary", firstName: "Secondary", lastName: "",
        phone: "+91 98765 43210", email: "secondary@example.invalid",
      }]);
    });

    it("matches the last ten phone digits, not partial numbers or digits in an email", async () => {
      expect((await (await POST(request({ ...contact, queryString: "9876543210" }))).json()).users).toHaveLength(1);
      expect((await (await POST(request({ ...contact, queryString: "543210" }))).json()).users).toHaveLength(0);
      expect((await (await POST(request({ ...contact, queryString: "9876543210@example.invalid" }))).json()).users).toHaveLength(0);
      expect((await (await POST(request({ ...contact, queryString: "secondary@example" }))).json()).users).toHaveLength(0);
    });

    it("limits individuals to their own identity and rejects callers without an active membership", async () => {
      state.actor = { userType: "individual" };
      expect((await (await POST(request(contact))).json()).users).toHaveLength(0);
      state.rows[0] = { ...state.rows[0], user_id: "actor" };
      expect((await (await POST(request(contact))).json()).users[0].userId).toBe("actor");
      state.actor = null;
      expect((await POST(request(contact))).status).toBe(403);
    });

    it("excludes superadmins and handles subsequent membership pages", async () => {
      const irrelevant = Array.from({ length: 1000 }, (_, index) => ({
        ...member, user_id: `member-${index}`, users: { ...member.users, email: `member-${index}@example.invalid` },
      }));
      state.rows = [...irrelevant, { ...member, user_id: "admin", users: { ...member.users, user_type: "superadmin" } }, member];
      const body = await (await POST(request(contact))).json();
      expect(body.users.map((user: { userId: string }) => user.userId)).toEqual(["secondary"]);
    });
  });

  it("excludes other studios, inactive and associated memberships even if client requests them", async () => {
    state.rows = [
      { ...member, user_id: "other", tenant_id: "coaching-studio" },
      { ...member, user_id: "inactive", status: "inactive" },
      { ...member, user_id: "associated", associated_company_id: "someone" },
      { ...member, user_id: "actor" },
      { ...member },
    ];
    const body = await (await POST(request({ ...search, enforceUnassociated: false, excludeUserId: "forged" }))).json();
    expect(body.users.map((user: { id: string }) => user.id)).toEqual(["secondary"]);
  });

  it("allows individuals to search associated companies and professionals", async () => {
    state.actor = { userType: "individual" };
    state.rows = [{ ...member, user_type: "company", associated_company_id: "other-company" }];
    const body = await (await POST(request({ ...search, targetUserType: "company" }))).json();
    expect(body.users).toHaveLength(1);
    expect(body.users[0].userType).toBe("company");
  });

  it.each([
    ["no membership", null, search],
    ["disallowed role", { userType: "professional" }, { ...search, targetUserType: "company" }],
  ])("rejects %s", async (_label, actor, input) => {
    state.actor = actor;
    expect((await POST(request(input))).status).toBe(403);
  });

  it("enforces the studio's search settings", async () => {
    state.config.professional = false;
    expect((await POST(request(search))).status).toBe(403);
  });

  it("requires a verified user and a configured studio", async () => {
    state.user = null;
    expect((await POST(request(search))).status).toBe(401);
    state.user = { id: "actor" };
    expect((await POST(request({ ...search, tenantId: "other-studio" }))).status).toBe(400);
  });
});
