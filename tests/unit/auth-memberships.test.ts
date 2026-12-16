import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/lib/auth/server", () => ({
  requireAuthUser: mocks.requireUser,
  toSessionProfile: (row: Record<string, unknown>) => ({
    id: row.id, tenantId: row.tenant_id, role: row.user_type,
    name: row.full_name, email: row.email, phone: row.phone_e164 ?? "",
    associatedCompanyId: row.associated_company_id ?? undefined,
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => ({ from: mocks.from, rpc: mocks.rpc }),
}));

import { POST as session } from "@/app/api/auth/session/route";
import { POST as register } from "@/app/api/auth/register/route";

const user = { id: "user-1", email: "one@example.com" };
const profile = {
  id: user.id, email: user.email, full_name: "One", phone_e164: null,
  tenant_id: "coaching-studio", user_type: "company", status: "active",
};
const membership = { user_type: "individual", status: "active", associated_company_id: "company-2" };

function request(body: object) {
  return new NextRequest("http://localhost/api/auth/session", {
    method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" },
  });
}

function query(result: object) {
  const chain = {
    select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn(), limit: vi.fn(), order: vi.fn(), update: vi.fn(),
  };
  chain.select.mockReturnValue(chain);
  chain.eq.mockReturnValue(chain);
  chain.order.mockReturnValue(chain);
  chain.maybeSingle.mockResolvedValue(result);
  chain.limit.mockReturnValue({
    maybeSingle: chain.maybeSingle,
    then: (resolve: (value: object) => unknown) => Promise.resolve(result).then(resolve),
  });
  chain.update.mockReturnValue(chain);
  return chain;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireUser.mockResolvedValue(user);
});

describe("membership session", () => {
  it("uses the current studio membership role and associations rather than the shared profile", async () => {
    mocks.from.mockImplementation((table: string) => query({
      data: table === "users" ? profile : membership, error: null,
    }));
    const response = await session(request({ tenantId: "training-studio" }));
    const body = await response.json();
    expect(body.profile).toMatchObject({
      tenantId: "training-studio", role: "individual", associatedCompanyId: "company-2",
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("returns no-profile for a new studio without an invitation", async () => {
    mocks.from.mockImplementation((table: string) => query({
      data: table === "users" ? profile : null, error: null,
    }));
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    expect(await (await session(request({ tenantId: "training-studio" }))).json()).toEqual({ status: "no-profile" });
    expect(mocks.rpc).toHaveBeenCalledWith("claim_tenant_invitation", expect.objectContaining({ p_user_id: user.id }));
  });

  it("claims a new identity's invitation and reads its membership", async () => {
    let lookups = 0;
    mocks.from.mockImplementation((table: string) => query({
      data: table === "users" ? null : (++lookups === 1 ? null : membership), error: null,
    }));
    mocks.rpc.mockResolvedValue({ data: { ...profile, tenant_id: "training-studio" }, error: null });
    const body = await (await session(request({ tenantId: "training-studio" }))).json();
    expect(body).toMatchObject({ status: "ok", claimed: true, profile: { role: "individual" } });
  });

  it("accepts an active secondary membership even if the original studio is inactive", async () => {
    mocks.from.mockImplementation((table: string) => query({
      data: table === "users" ? { ...profile, status: "inactive" } : membership, error: null,
    }));
    expect(await (await session(request({ tenantId: "training-studio" }))).json())
      .toMatchObject({ status: "ok", profile: { role: "individual" } });
  });

  it("rejects an inactive membership", async () => {
    const row = profile;
    const member = { ...membership, status: "inactive" };
    mocks.from.mockImplementation((table: string) => query({ data: table === "users" ? row : member, error: null }));
    expect((await session(request({ tenantId: "training-studio" }))).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("does not claim invitations during passive session refresh", async () => {
    mocks.from.mockImplementation((table: string) => query({ data: table === "users" ? profile : null, error: null }));
    expect(await (await session(request({ tenantId: "training-studio", claimInvitation: false }))).json()).toEqual({ status: "no-profile" });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("retains platform-only superadmin bootstrap", async () => {
    mocks.from.mockReturnValue(query({ data: { ...profile, user_type: "superadmin", tenant_id: "platform" }, error: null }));
    expect(await (await session(request({ tenantId: "platform" }))).json()).toMatchObject({ status: "ok", profile: { role: "superadmin" } });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("claims a pending platform superadmin invitation", async () => {
    mocks.from.mockImplementation((table: string) => query({
      data: table === "users" ? null : { user_type: "superadmin" }, error: null,
    }));
    mocks.rpc.mockResolvedValue({
      data: { ...profile, user_type: "superadmin", tenant_id: "platform" }, error: null,
    });
    expect(await (await session(request({ tenantId: "platform" }))).json())
      .toMatchObject({ status: "ok", claimed: true, profile: { role: "superadmin" } });
    expect(mocks.rpc).toHaveBeenCalledWith("claim_invitation", expect.objectContaining({ p_tenant_id: "platform" }));
  });

  it("does not claim a non-superadmin platform invitation", async () => {
    mocks.from.mockImplementation((table: string) => query({
      data: table === "users" ? null : { user_type: "individual" }, error: null,
    }));
    expect(await (await session(request({ tenantId: "platform" }))).json()).toEqual({ status: "no-profile" });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("rejects an inactive superadmin", async () => {
    mocks.from.mockReturnValue(query({ data: { ...profile, user_type: "superadmin", status: "inactive" }, error: null }));
    expect((await session(request({ tenantId: "platform" }))).status).toBe(403);
  });
});

describe("membership registration", () => {
  const input = { tenantId: "training-studio", userType: "individual", fullName: "One" };

  it("registers an existing identity through the service RPC", async () => {
    mocks.from.mockImplementation((table: string) => query({
      data: table === "users" ? profile : table === "invitations" ? [] : null, error: null,
    }));
    mocks.rpc.mockResolvedValue({
      data: { ...profile, tenant_id: "training-studio", user_type: "individual" }, error: null,
    });
    const body = await (await register(request(input))).json();
    expect(body.profile).toMatchObject({ tenantId: "training-studio", role: "individual" });
    expect(mocks.rpc).toHaveBeenCalledWith("register_tenant_membership", expect.objectContaining({
      p_user_id: user.id, p_tenant_id: "training-studio", p_user_type: "individual",
    }));
  });

  it("registers a first-time identity through the same atomic RPC", async () => {
    mocks.from.mockImplementation((table: string) => query({
      data: table === "invitations" ? [] : null, error: null,
    }));
    mocks.rpc.mockResolvedValue({
      data: { ...profile, tenant_id: "training-studio", user_type: "individual" }, error: null,
    });
    expect((await register(request(input))).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledOnce();
  });

  it.each([
    ["inactive membership", profile, { status: "inactive" }, 403],
    ["existing membership", profile, { status: "active" }, 409],
    ["superadmin", { ...profile, user_type: "superadmin" }, null, 403],
  ])("rejects registration for %s", async (_label, row, member, status) => {
    mocks.from.mockImplementation((table: string) => query({
      data: table === "users" ? row : member, error: null,
    }));
    expect((await register(request(input))).status).toBe(status);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("allows an identity inactive in its original studio to register in another", async () => {
    mocks.from.mockImplementation((table: string) => query({
      data: table === "users" ? { ...profile, status: "inactive" } : table === "invitations" ? [] : null,
      error: null,
    }));
    mocks.rpc.mockResolvedValue({
      data: { ...profile, status: "inactive", tenant_id: "training-studio", user_type: "individual" }, error: null,
    });
    expect((await register(request(input))).status).toBe(200);
  });

  it("refuses a pending invitation rather than replacing its role", async () => {
    mocks.from.mockImplementation((table: string) => query({
      data: table === "users" ? profile : table === "invitations" ? [{ id: "invitation" }] : null, error: null,
    }));
    expect((await register(request(input))).status).toBe(409);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each(["tenant_memberships", "invitations"])("logs %s lookup failures without exposing details", async (failedTable) => {
    const logger = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mocks.from.mockImplementation((table: string) => query({
        data: table === "users" ? profile : table === "invitations" ? [] : null,
        error: table === failedTable ? { message: "database detail" } : null,
      }));
      const response = await register(request(input));
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: "Registration failed. Please try again." });
      expect(logger).toHaveBeenCalledWith(expect.stringContaining("lookup failed"), "database detail");
    } finally {
      logger.mockRestore();
    }
  });

  it("rejects a client-provided superadmin role", async () => {
    expect((await register(request({ ...input, userType: "superadmin" }))).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
