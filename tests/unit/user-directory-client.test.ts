import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/firestore", () => ({}));
vi.mock("@/services/firebase", () => ({ db: {} }));
vi.mock("@/services/programs.service", () => ({}));
vi.mock("@/services/events.service", () => ({}));
vi.mock("@/lib/db/functions", () => ({}));
vi.mock("@/services/notification.service", () => ({}));
vi.mock("@/services/development-plans.service", () => ({}));
vi.mock("@/services/cohorts.service", () => ({}));
vi.mock("@/lib/auth/client", () => ({
  auth: { currentUser: { uid: "actor", getIdToken: async () => "verified-token" } },
}));

import { searchUsers } from "@/services/search.service";
import { searchUsersByPhoneOrEmail } from "@/services/assignment.service";

describe("studio directory client", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("uses the trusted studio directory and preserves additional caller filters", async () => {
    const fetcher = vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ users: [
        { id: "secondary", userType: "professional", associatedCompanyId: null, associatedProfessionalId: null },
        { id: "excluded", userType: "professional", associatedCompanyId: null, associatedProfessionalId: null },
        { id: "associated", userType: "professional", associatedCompanyId: "company", associatedProfessionalId: null },
      ] }),
    });
    vi.stubGlobal("fetch", fetcher);
    const users = await searchUsers({
      tenantId: "training-studio", queryString: "coach", targetUserType: "professional",
      enforceUnassociated: true, excludeUserId: "excluded",
    });
    expect(users.map((row) => row.id)).toEqual(["secondary"]);
    expect(fetcher).toHaveBeenCalledWith("/api/users/directory", expect.objectContaining({
      body: JSON.stringify({ tenantId: "training-studio", queryString: "coach", targetUserType: "professional" }),
    }));
  });

  it("does not send one-character searches", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    expect(await searchUsers({ tenantId: "training-studio", queryString: "x", targetUserType: "individual", enforceUnassociated: false })).toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("routes assignment contact searches through the verified directory", async () => {
    const result = { id: "secondary", userId: "secondary", userType: "professional", tenantId: "training-studio",
      fullName: "Secondary User", firstName: "Secondary", lastName: "User", phone: "+919876543210", email: "user@example.invalid" };
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ users: [result] }) });
    vi.stubGlobal("fetch", fetcher);
    expect(await searchUsersByPhoneOrEmail("user@example.invalid", "training-studio")).toEqual([result]);
    expect(fetcher).toHaveBeenCalledWith("/api/users/directory", expect.objectContaining({
      headers: expect.objectContaining({ Authorization: "Bearer verified-token" }),
      body: JSON.stringify({ mode: "assignment-contact", tenantId: "training-studio", queryString: "user@example.invalid" }),
    }));
  });
});
