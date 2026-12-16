import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireAuthUser: vi.fn(),
  getDoc: vi.fn(),
  membership: vi.fn(),
  handler: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/server", () => ({ requireAuthUser: mocks.requireAuthUser }));
vi.mock("@/server/db", () => ({ adminDb: { getDoc: mocks.getDoc } }));
vi.mock("@/lib/db/firestore", () => ({ doc: (_db: unknown, table: string, id: string) => ({ table, id }) }));
vi.mock("@/server/tenant-membership", () => ({ getActiveTenantMembership: mocks.membership }));
vi.mock("@/server/functions", () => ({ functionRegistry: { test: mocks.handler } }));

import { POST } from "@/app/api/fn/[name]/route";

function request(data: Record<string, unknown>, tenant = "training-studio") {
  return new NextRequest("http://localhost/api/fn/test", {
    method: "POST",
    headers: { "content-type": "application/json", ...(tenant ? { "x-studio-id": tenant } : {}) },
    body: JSON.stringify({ data }),
  });
}
const context = { params: Promise.resolve({ name: "test" }) };

beforeEach(() => {
  mocks.requireAuthUser.mockReset().mockResolvedValue({ id: "user", email: "user@example.invalid" });
  mocks.getDoc.mockReset().mockResolvedValue({
    exists: () => true,
    data: () => ({ userType: "individual", tenantId: "coaching-studio", status: "active", fullName: "User" }),
  });
  mocks.membership.mockReset().mockResolvedValue({
    userType: "professional", associatedCompanyId: "company", associatedProfessionalId: null, companyName: null,
  });
  mocks.handler.mockReset().mockResolvedValue({ ok: true });
});

describe("callable studio context", () => {
  it("uses the verified membership role rather than the shared profile's original role", async () => {
    const response = await POST(request({ tenantId: "training-studio" }), context);
    expect(response.status).toBe(200);
    expect(mocks.membership).toHaveBeenCalledWith("user", "training-studio");
    expect(mocks.handler.mock.calls[0][1].profile).toMatchObject({
      tenantId: "training-studio", userType: "professional", associatedCompanyId: "company",
    });
  });

  it("rejects a missing membership or conflicting studio context", async () => {
    mocks.membership.mockResolvedValue(null);
    expect((await POST(request({ tenantId: "training-studio" }), context)).status).toBe(403);
    expect((await POST(request({ tenantId: "coaching-studio" }), context)).status).toBe(403);
    expect(mocks.handler).not.toHaveBeenCalled();
  });

  it("allows an active superadmin without a studio membership", async () => {
    mocks.getDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({ userType: "superadmin", tenantId: "platform", status: "active", fullName: "Admin" }),
    });
    const response = await POST(request({ tenantId: "training-studio" }, ""), context);
    expect(response.status).toBe(200);
    expect(mocks.membership).not.toHaveBeenCalled();
  });
});
