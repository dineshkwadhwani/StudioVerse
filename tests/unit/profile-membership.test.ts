import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getDoc: vi.fn(), getDocs: vi.fn(), setDoc: vi.fn(), membership: vi.fn() }));
vi.mock("@/lib/db/firestore", () => ({
  doc: (_db: unknown, table: string, id: string) => ({ table, id }),
  collection: (_db: unknown, table: string) => ({ table }),
  where: (field: string, _op: string, value: unknown) => ({ field, value }),
  query: (...args: unknown[]) => args,
  limit: (value: number) => value,
  getDoc: mocks.getDoc,
  getDocs: mocks.getDocs,
  setDoc: mocks.setDoc,
  serverTimestamp: () => "now",
}));
vi.mock("@/lib/db/storage", () => ({}));
vi.mock("@/services/firebase", () => ({ db: {}, storage: {} }));
vi.mock("@/services/wallet.service", () => ({}));
vi.mock("@/services/notification.service", () => ({}));
vi.mock("@/services/manage-users.service", () => ({ getUserById: mocks.membership }));

import { getUserProfile, getUserProfileByPhone, saveUserProfile } from "@/services/profile.service";

beforeEach(() => {
  mocks.membership.mockReset();
  mocks.getDocs.mockReset();
  mocks.setDoc.mockReset().mockResolvedValue(undefined);
  mocks.getDoc.mockReset().mockResolvedValue({
    exists: () => true,
    id: "user",
    data: () => ({
      userType: "individual", profileType: "individual", tenantId: "coaching-studio", fullName: "Shared Name",
      email: "shared@example.invalid", status: "active",
    }),
  });
});

describe("shared profile with studio membership", () => {
  it("uses the current studio role without changing shared profile details", async () => {
    mocks.membership.mockResolvedValue({ userType: "professional", status: "active" });
    const profile = await getUserProfile({ userId: "user", tenantId: "training-studio" });
    expect(profile).toMatchObject({
      fullName: "Shared Name", email: "shared@example.invalid", userType: "professional", tenantId: "training-studio",
    });
    expect(mocks.membership).toHaveBeenCalledWith("user", "training-studio");
  });

  it("does not return a studio profile without an active membership", async () => {
    mocks.membership.mockResolvedValue(null);
    await expect(getUserProfile({ userId: "user", tenantId: "training-studio" })).resolves.toBeNull();
  });

  it("preserves the original tenant and role when saving shared fields from another studio", async () => {
    mocks.membership.mockResolvedValue({ userType: "professional", status: "active" });
    await saveUserProfile({
      userId: "user", tenantId: "training-studio", userType: "professional",
      fullName: "Shared Name", email: "shared@example.invalid", phoneE164: "",
    });
    expect(mocks.setDoc.mock.calls[0][1]).toMatchObject({
      tenantId: "coaching-studio", userType: "individual", profileType: "individual", fullName: "Shared Name",
    });
  });

  it("calculates profile completion using the studio membership role", async () => {
    mocks.membership.mockResolvedValue({ userType: "professional", status: "active" });
    const input = {
      userId: "user", tenantId: "training-studio", fullName: "Shared Name",
      email: "shared@example.invalid", phoneE164: "",
    };
    await saveUserProfile({ ...input, userType: "professional" });
    const expectedCompletion = mocks.setDoc.mock.calls[0][1].profileCompletionPercent;
    await saveUserProfile({ ...input, userType: "individual" });
    expect(mocks.setDoc.mock.calls[1][1].profileCompletionPercent).toBe(expectedCompletion);
  });

  it("does not introduce a secondary studio role into the shared legacy profile type", async () => {
    mocks.getDoc.mockResolvedValue({
      exists: () => true,
      id: "user",
      data: () => ({
        userType: "individual", tenantId: "coaching-studio", fullName: "Shared Name",
        email: "shared@example.invalid", status: "active",
      }),
    });
    mocks.membership.mockResolvedValue({ userType: "professional", status: "active" });
    await saveUserProfile({
      userId: "user", tenantId: "training-studio", userType: "professional",
      fullName: "Shared Name", email: "shared@example.invalid", phoneE164: "",
    });
    expect(mocks.setDoc.mock.calls[0][1].profileType).toBe("individual");
  });

  it("finds a secondary-studio member by phone and applies that studio's role", async () => {
    mocks.getDocs.mockResolvedValue({ docs: [{
      id: "secondary", data: () => ({ tenantId: "coaching-studio", userType: "individual", fullName: "Shared" }),
    }] });
    mocks.membership.mockResolvedValue({ userType: "professional", status: "active" });
    expect(await getUserProfileByPhone({ phoneE164: "+911234567890", tenantId: "training-studio" }))
      .toMatchObject({ tenantId: "training-studio", userType: "professional" });
    expect(mocks.membership).toHaveBeenCalledWith("secondary", "training-studio");
  });

  it("skips phone matches without an active membership in the selected studio", async () => {
    mocks.getDocs.mockResolvedValue({ docs: [{ id: "other", data: () => ({ fullName: "Other", userType: "individual" }) }] });
    mocks.membership.mockResolvedValue(null);
    await expect(getUserProfileByPhone({ phoneE164: "+911234567890", tenantId: "training-studio" })).resolves.toBeNull();
  });

  it("does not return another user's global superadmin profile by studio phone lookup", async () => {
    mocks.getDocs.mockResolvedValue({ docs: [{ id: "admin", data: () => ({ fullName: "Admin", userType: "superadmin" }) }] });
    mocks.membership.mockResolvedValue(null);
    await expect(getUserProfileByPhone({ phoneE164: "+911234567890", tenantId: "training-studio" })).resolves.toBeNull();
  });
});
