import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  actor: { id: "actor" } as { id: string } | null,
  memberships: {} as Record<string, { userType: string; associatedCompanyId: string | null; associatedProfessionalId: string | null; companyName: string | null } | null>,
  tables: {} as Record<string, Record<string, unknown>[]>,
  writes: [] as { table: string; operation: string; values: Record<string, unknown> }[],
  fail: false,
  logFailure: false,
  logThrows: false,
  tenantFailure: false,
}));

vi.mock("@/lib/auth/server", () => ({ requireAuthUser: async () => state.actor }));
vi.mock("@/tenants", () => ({ getTenantConfigById: (id: string) => ["coaching-studio", "training-studio"].includes(id) ? { id } : null }));
vi.mock("@/server/tenant-membership", () => ({
  getActiveTenantMembership: async (id: string, tenant: string) => state.memberships[`${tenant}:${id}`] ?? null,
}));
vi.mock("@/lib/notifications/templateResolver", () => ({
  getTenantDisplayName: () => "Studio", resolveTemplateForTenant: () => null,
}));
vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => ({
    from(table: string) {
      let operation = "select";
      let values: Record<string, unknown> = {};
      let limit = Infinity;
      const filters: [string, unknown][] = [];
      const builder = {
        select() { return builder; },
        eq(key: string, value: unknown) { filters.push([key, value]); return builder; },
        is(key: string, value: unknown) { filters.push([key, value]); return builder; },
        limit(n: number) { limit = n; return builder; },
        update(row: Record<string, unknown>) { operation = "update"; values = row; return builder; },
        insert(row: Record<string, unknown>) { operation = "insert"; values = row; return builder; },
        async maybeSingle() { return execute(true); },
        async single() { return execute(true); },
        then(resolve: (value: unknown) => void, reject: (reason: unknown) => void) {
          return Promise.resolve(execute(false)).then(resolve, reject);
        },
      };
      function execute(single: boolean) {
        if (state.fail) return { data: null, error: { message: "private database details" } };
        if (table === "tenants" && state.tenantFailure) throw new Error("private tenant lookup failure");
        if (table === "notification_logs" && state.logThrows) throw new Error("private log failure");
        if (table === "notification_logs" && state.logFailure) return { data: null, error: { message: "log failure" } };
        const tableRows = state.tables[table] ?? [];
        let rows = tableRows.filter((row) => filters.every(([key, value]) => row[key] === value)).slice(0, limit);
        if (operation === "insert") {
          const row = { id: "invitation-1", ...values };
          tableRows.push(row);
          state.tables[table] = tableRows;
          rows = [row];
        } else if (operation === "update") {
          rows.forEach((row) => Object.assign(row, values));
        }
        if (operation !== "select") state.writes.push({ table, operation, values });
        return { data: single ? rows[0] ?? null : rows, error: null };
      }
      return builder;
    },
  }),
}));

import { POST } from "@/app/api/users/create-scoped/route";
import { NextRequest } from "next/server";

const actorMembership = { userType: "company", associatedCompanyId: null, associatedProfessionalId: null, companyName: "Company" };
const targetProfile = { id: "target", email: "person@example.com", full_name: "Existing Name", first_name: "Existing", last_name: "Name", phone_e164: "+919999999999", user_type: "professional", status: "active" };
const request = (body: Record<string, unknown>) => new NextRequest("http://localhost/api/users/create-scoped", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});
const create = { tenantId: "training-studio", action: "create", targetUserType: "individual", firstName: "New", lastName: "Name", email: "Person@example.com", phoneE164: "9999999999" };

describe("managed users and tenant memberships", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
  beforeEach(() => {
    state.actor = { id: "actor" };
    state.memberships = { "training-studio:actor": actorMembership };
    state.tables = {
      users: [{ id: "actor", status: "active" }, { ...targetProfile }],
      tenant_memberships: [],
      invitations: [],
      tenants: [{ id: "training-studio", mail_config: {}, data: {} }],
    };
    state.writes = [];
    state.fail = false;
    state.logFailure = false;
    state.logThrows = false;
    state.tenantFailure = false;
    vi.stubEnv("RESEND_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network disabled in test")));
  });

  it("rejects actors without an active membership in the requested studio", async () => {
    const response = await POST(request({ ...create, tenantId: "coaching-studio" }));
    expect(response.status).toBe(403);
    expect(state.writes).toEqual([]);
  });

  it("invites an existing identity from another studio without changing its profile or wallet", async () => {
    const response = await POST(request(create));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.user.isPending).toBe(true);
    expect(body.deliveryStatus).toBe("blocked");
    expect(state.tables.users[1]).toEqual(targetProfile);
    expect(state.writes.filter((write) => write.table !== "notification_logs")).toEqual([expect.objectContaining({
      table: "invitations", operation: "insert",
      values: expect.objectContaining({ tenant_id: "training-studio", user_type: "individual", associated_company_id: "actor" }),
    })]);
  });

  it("reuses a matching pending invitation without creating another", async () => {
    state.tables.tenants[0].mail_config = { enabled: true, fromEmail: "studio@example.invalid", fromName: "Studio" };
    vi.mocked(fetch).mockResolvedValue(new Response("{}", { status: 200 }));
    const first = await POST(request(create));
    const second = await POST(request(create));
    expect(await first.json()).toMatchObject({ operation: "created", deliveryStatus: "sent" });
    const body = await second.json();
    expect(body.operation).toBe("associated");
    expect(body.deliveryStatus).toBe("not_sent");
    expect(body.user.isPending).toBe(true);
    expect(state.tables.invitations).toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("reports provider acceptance without implying delivery", async () => {
    state.tables.tenants[0].mail_config = { enabled: true, fromEmail: "studio@example.invalid", fromName: "Studio" };
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ id: "message" }), { status: 200 }));
    const response = await POST(request(create));
    expect((await response.json()).deliveryStatus).toBe("sent");
    expect(state.tables.invitations).toHaveLength(1);
    expect(state.tables.notification_logs[0]).toMatchObject({ status: "sent", provider_message_id: "message" });
  });

  it.each(["provider error", "network error"] as const)("retains the invitation when %s prevents delivery", async (failure) => {
    state.tables.tenants[0].mail_config = { enabled: true, fromEmail: "studio@example.invalid", fromName: "Studio" };
    if (failure === "provider error") {
      vi.mocked(fetch).mockResolvedValue(new Response("private provider error", { status: 503 }));
    }
    const response = await POST(request(create));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.deliveryStatus).toBe("failed");
    expect(JSON.stringify(body)).not.toContain("private provider");
    expect(state.tables.invitations).toHaveLength(1);
    expect(state.tables.notification_logs[0].status).toBe("failed");
  });

  it("reports failed delivery without losing the invitation when configuration lookup throws", async () => {
    state.tenantFailure = true;
    const response = await POST(request(create));
    expect((await response.json()).deliveryStatus).toBe("failed");
    expect(state.tables.invitations).toHaveLength(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps the accepted status when provider response metadata is malformed", async () => {
    state.tables.tenants[0].mail_config = { enabled: true, fromEmail: "studio@example.invalid", fromName: "Studio" };
    vi.mocked(fetch).mockResolvedValue(new Response("null", { status: 200 }));
    const response = await POST(request(create));
    expect((await response.json()).deliveryStatus).toBe("sent");
  });

  it.each(["error", "exception"] as const)("does not misreport an accepted email if notification logging returns an %s", async (failure) => {
    state.tables.tenants[0].mail_config = { enabled: true, fromEmail: "studio@example.invalid", fromName: "Studio" };
    state.logFailure = failure === "error";
    state.logThrows = failure === "exception";
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(fetch).mockResolvedValue(new Response("{}", { status: 200 }));
    const response = await POST(request(create));
    expect((await response.json()).deliveryStatus).toBe("sent");
    expect(state.tables.invitations).toHaveLength(1);
  });

  it("reports blocked notifications without attempting an email", async () => {
    state.tables.tenants[0].mail_config = { enabled: true, fromEmail: "studio@example.invalid", fromName: "Studio" };
    state.tables.tenants[0].data = { notificationSettings: { toggles: { managedUserWelcome: false } } };
    const response = await POST(request(create));
    expect((await response.json()).deliveryStatus).toBe("blocked");
    expect(fetch).not.toHaveBeenCalled();
    expect(state.tables.invitations).toHaveLength(1);
  });

  it("rejects roster requests for someone else's scope", async () => {
    const response = await POST(request({ tenantId: "training-studio", action: "list", scopeId: "other" }));
    expect(response.status).toBe(403);
  });

  it("resolves another active studio member without relying on client membership RLS", async () => {
    state.memberships["training-studio:target"] = {
      userType: "individual", associatedCompanyId: "actor", associatedProfessionalId: null, companyName: "Training Company",
    };
    const response = await POST(request({ tenantId: "training-studio", action: "identity", userId: "target" }));
    expect(await response.json()).toMatchObject({
      user: { id: "target", tenantId: "training-studio", userType: "individual", associatedCompanyId: "actor" },
    });
    const missing = await POST(request({ tenantId: "coaching-studio", action: "identity", userId: "target" }));
    expect(missing.status).toBe(403);
  });

  it("allows an active superadmin to resolve studio memberships but not an inactive one", async () => {
    state.tables.users[0].user_type = "superadmin";
    state.memberships["training-studio:target"] = {
      userType: "individual", associatedCompanyId: null, associatedProfessionalId: null, companyName: null,
    };
    const body = { tenantId: "training-studio", action: "identity", userId: "target" };
    expect((await POST(request(body))).status).toBe(200);
    state.tables.users[0].status = "inactive";
    expect((await POST(request(body))).status).toBe(403);
  });

  it("limits the roster to the actor's tenant and associations", async () => {
    state.tables.tenant_memberships = [
      { user_id: "target", tenant_id: "training-studio", user_type: "individual", status: "active", associated_company_id: "actor", associated_professional_id: null, company_name: "Company", users: targetProfile },
      { user_id: "other", tenant_id: "coaching-studio", user_type: "individual", status: "active", associated_company_id: "actor", associated_professional_id: null, company_name: "Company", users: targetProfile },
    ];
    const response = await POST(request({ tenantId: "training-studio", action: "list", scopeId: "actor" }));
    const body = await response.json();
    expect(body.users).toHaveLength(1);
    expect(body.users[0]).toMatchObject({ id: "target", tenantId: "training-studio", userType: "individual" });
  });

  it("associates only the matching active studio membership, leaving the shared role unchanged", async () => {
    state.tables.tenant_memberships = [
      { user_id: "target", tenant_id: "training-studio", user_type: "individual", status: "active", associated_company_id: null, associated_professional_id: null, company_name: null },
      { user_id: "target", tenant_id: "coaching-studio", user_type: "professional", status: "active", associated_company_id: "other", associated_professional_id: null, company_name: "Other" },
    ];
    const response = await POST(request(create));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ deliveryStatus: "not_sent", user: { userType: "individual" } });
    expect(state.tables.tenant_memberships[0].associated_company_id).toBe("actor");
    expect(state.tables.tenant_memberships[1].associated_company_id).toBe("other");
    expect(state.tables.users[1]).toEqual(targetProfile);
  });

  it("uses studio membership status rather than legacy profile status", async () => {
    state.tables.users[0].status = "inactive";
    state.tables.users[1].status = "inactive";
    state.tables.tenant_memberships = [{
      user_id: "target", tenant_id: "training-studio", user_type: "individual", status: "active",
      associated_company_id: null, associated_professional_id: null, company_name: null,
    }];
    const response = await POST(request(create));
    expect(response.status).toBe(200);
    expect((await response.json()).user.status).toBe("active");
  });

  it("rejects inactive, mismatched and already-associated memberships", async () => {
    for (const variant of [
      { status: "inactive", user_type: "individual", associated_company_id: null },
      { status: "active", user_type: "professional", associated_company_id: null },
      { status: "active", user_type: "individual", associated_company_id: "another-company" },
    ]) {
      state.tables.tenant_memberships = [{ user_id: "target", tenant_id: "training-studio", associated_professional_id: null, company_name: null, ...variant }];
      expect((await POST(request(create))).status).toBe(409);
    }
    expect(state.writes).toEqual([]);
  });

  it("does not replace a different professional association", async () => {
    state.tables.tenant_memberships = [{
      user_id: "target", tenant_id: "training-studio", user_type: "individual", status: "active",
      associated_company_id: "actor", associated_professional_id: "other", company_name: "Company",
    }];
    state.memberships["training-studio:coach"] = {
      userType: "professional", associatedCompanyId: "actor", associatedProfessionalId: null, companyName: "Company",
    };
    const response = await POST(request({ ...create, coachProfessionalId: "coach" }));
    expect(response.status).toBe(409);
    expect(state.writes).toEqual([]);
  });

  it("does not reveal a phone match outside the actor's studio scope", async () => {
    state.memberships["training-studio:target"] = { ...actorMembership, userType: "individual", associatedCompanyId: "other" };
    const response = await POST(request({ ...create, action: "lookup" }));
    expect(await response.json()).toEqual({ found: false });
  });

  it("rejects an unavailable professional and hides backend errors", async () => {
    expect((await POST(request({ ...create, coachProfessionalId: "other" }))).status).toBe(400);
    state.fail = true;
    const response = await POST(request(create));
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("private database");
  });
});
