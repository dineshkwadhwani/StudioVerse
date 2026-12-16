import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FnCaller } from "@/server/functions/types";

const mocks = vi.hoisted(() => ({
  getDoc: vi.fn(),
  membership: vi.fn(),
  membershipRoles: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/server/db", () => ({ adminDb: { getDoc: mocks.getDoc } }));
vi.mock("@/server/tenant-membership", () => ({ getActiveTenantMembership: mocks.membership }));
vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => mocks.membershipRoles(),
        }),
      }),
    }),
  }),
}));
vi.mock("@/lib/db/firestore", () => ({
  doc: (_db: unknown, table: string, id: string) => ({ table, id }),
  TREASURY_OWNER_USER_ID: "9767676738",
}));

import {
  issueProfileCompletionReward,
  issueRegistrationBonus,
  processReferralJoinWithTreasury,
} from "@/server/functions/wallets/handlers";
import { resolveEarningsRecipientForUser } from "@/server/functions/wallets/treasury";

const membership = (userType: "individual" | "professional" | "company", associatedCompanyId: string | null = null) => ({
  userType,
  associatedCompanyId,
  associatedProfessionalId: null,
  companyName: null,
});
const caller: FnCaller = {
  uid: "user-1",
  email: null,
  profile: {
    id: "user-1", tenantId: "coaching-studio", userType: "individual", status: "active",
    fullName: "User", associatedCompanyId: null,
  },
};

beforeEach(() => {
  mocks.membership.mockReset();
  mocks.membershipRoles.mockReset().mockResolvedValue({ data: [{ user_type: "individual" }], error: null });
  mocks.getDoc.mockReset().mockImplementation(({ table, id }: { table: string; id: string }) => ({
    exists: () => true,
    data: () => table === "tenants"
      ? { walletConfig: { registrationFreeCoins: 0 } }
      : { userType: "individual", tenantId: "coaching-studio", fullName: id, status: "active", profileCompletionPercent: 100 },
  }));
});

describe("tenant-scoped wallet membership", () => {
  it("uses the requested studio membership, not the profile's original studio", async () => {
    mocks.membership.mockResolvedValue(membership("professional"));
    await expect(issueRegistrationBonus({ userId: "user-1", tenantId: "training-studio" }, caller))
      .resolves.toEqual({ status: "skipped", reason: "no-registration-bonus" });
    expect(mocks.membership).toHaveBeenCalledWith("user-1", "training-studio");
  });

  it("uses active membership status instead of the original studio profile status", async () => {
    mocks.membership.mockResolvedValue(membership("professional"));
    mocks.getDoc.mockImplementation(({ table, id }: { table: string; id: string }) => ({
      exists: () => true,
      data: () => table === "tenants"
        ? { walletConfig: { registrationFreeCoins: 0 } }
        : { userType: "individual", tenantId: "coaching-studio", fullName: id, status: "inactive" },
    }));
    const inactiveOriginalStudioCaller = {
      ...caller,
      profile: { ...caller.profile!, status: "inactive" },
    };

    await expect(issueRegistrationBonus(
      { userId: "user-1", tenantId: "training-studio" },
      inactiveOriginalStudioCaller,
    )).resolves.toEqual({ status: "skipped", reason: "no-registration-bonus" });
  });

  it("rejects a wallet reward for a missing or inactive studio membership", async () => {
    mocks.membership.mockResolvedValue(null);
    await expect(issueRegistrationBonus({ userId: "user-1", tenantId: "training-studio" }, caller))
      .rejects.toMatchObject({ code: "failed-precondition" });
  });

  it("rejects referral processing when the joining identity is not a member of that studio", async () => {
    mocks.membership.mockResolvedValue(null);
    await expect(processReferralJoinWithTreasury(
      { userId: "user-1", tenantId: "training-studio", userType: "individual" },
      caller,
    )).rejects.toMatchObject({ code: "failed-precondition" });
    expect(mocks.membership).toHaveBeenCalledWith("user-1", "training-studio");
  });

  it("resolves the company association from the requested studio", async () => {
    mocks.membership.mockImplementation(async (id: string) =>
      id === "user-1" ? membership("professional", "company-1") : membership("company"));
    await expect(resolveEarningsRecipientForUser({ userId: "user-1", tenantId: "training-studio" }))
      .resolves.toEqual({ walletUserId: "company-1", walletUserType: "company", walletUserName: "company-1" });
    expect(mocks.membership).toHaveBeenCalledWith("company-1", "training-studio");
  });

  it("refuses to redirect earnings to an inactive or unrelated company", async () => {
    mocks.membership.mockImplementation(async (id: string) =>
      id === "user-1" ? membership("professional", "company-1") : null);
    await expect(resolveEarningsRecipientForUser({ userId: "user-1", tenantId: "training-studio" }))
      .rejects.toThrow("Associated company");
  });

  it("ignores a forged global completion value and evaluates the selected membership role", async () => {
    mocks.membership.mockResolvedValue(membership("professional"));
    mocks.membershipRoles.mockResolvedValue({
      data: [{ user_type: "individual" }, { user_type: "professional" }],
      error: null,
    });

    await expect(issueProfileCompletionReward(
      { userId: "user-1", tenantId: "training-studio" },
      caller,
    )).resolves.toEqual({
      status: "skipped",
      reason: "profile-not-complete",
      rewardCoins: 0,
    });
  });
});
