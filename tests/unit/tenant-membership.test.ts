import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ maybeSingle: vi.fn(), eq: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => ({
    from: () => ({ select: () => ({ eq: mocks.eq }) }),
  }),
}));

import { getActiveTenantMembership } from "@/server/tenant-membership";

describe("active tenant membership lookup", () => {
  beforeEach(() => {
    mocks.eq.mockReset();
    mocks.eq.mockReturnValueOnce({ eq: mocks.eq }).mockReturnValueOnce({ maybeSingle: mocks.maybeSingle });
    mocks.maybeSingle.mockReset();
  });

  it("returns the role and associations for the specified user and studio", async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: {
        user_type: "professional", status: "active", associated_company_id: "company",
        associated_professional_id: null, company_name: "Company",
      },
      error: null,
    });
    await expect(getActiveTenantMembership("user", "training-studio")).resolves.toEqual({
      userType: "professional", associatedCompanyId: "company", associatedProfessionalId: null, companyName: "Company",
    });
    expect(mocks.eq).toHaveBeenNthCalledWith(1, "user_id", "user");
    expect(mocks.eq).toHaveBeenNthCalledWith(2, "tenant_id", "training-studio");
  });

  it("does not grant access for inactive memberships", async () => {
    mocks.maybeSingle.mockResolvedValue({ data: { status: "inactive" }, error: null });
    await expect(getActiveTenantMembership("user", "training-studio")).resolves.toBeNull();
  });

  it("surfaces database errors", async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null, error: { message: "failed" } });
    const logger = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(getActiveTenantMembership("user", "training-studio")).rejects.toThrow("Could not verify");
    logger.mockRestore();
  });
});
