import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  actor: { id: "actor" } as { id: string } | null,
  rpc: vi.fn(),
}));
vi.mock("@/lib/auth/server", () => ({ requireAuthUser: async () => state.actor }));
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: () => ({ rpc: state.rpc }) }));
vi.mock("@/tenants", () => ({ getTenantConfigById: (id: string) => id === "training-studio" ? {} : null }));
import { POST } from "@/app/api/cohorts/save-scoped/route";

const professionalId = "11111111-1111-4111-8111-111111111111";
const memberId = "22222222-2222-4222-8222-222222222222";
const request = (body: Record<string, unknown>) => new NextRequest("http://localhost/api/cohorts/save-scoped", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});
const body = {
  tenantId: "training-studio", name: "Team", professionalId,
  memberIds: [memberId, "pending-invitation"], newInvitations: [],
};

describe("trusted cohort save route", () => {
  beforeEach(() => {
    state.actor = { id: "actor" };
    state.rpc.mockReset().mockResolvedValue({ data: { cohortId: "cohort", previousMemberIds: [] }, error: null });
  });
  it("uses the authenticated actor and passes invitation IDs separately from the actor", async () => {
    const response = await POST(request({ ...body, actorId: "forged" }));
    expect(response.status).toBe(200);
    expect(state.rpc).toHaveBeenCalledWith("save_cohort_with_memberships", expect.objectContaining({
      p_actor_id: "actor", p_tenant_id: "training-studio", p_member_ids: body.memberIds, p_new_invitations: [],
    }));
  });
  it("rejects unknown studios and unauthenticated callers", async () => {
    expect((await POST(request({ ...body, tenantId: "unknown" }))).status).toBe(400);
    state.actor = null;
    expect((await POST(request(body))).status).toBe(401);
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it("does not expose database failures", async () => {
    state.rpc.mockResolvedValue({ error: { code: "XX000", message: "private details" } });
    const response = await POST(request(body));
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("private details");
  });
});
