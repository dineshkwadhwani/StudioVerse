import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  profile: {} as Record<string, unknown> | null,
  memberships: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/auth/client", () => ({ auth: { currentUser: { uid: "user-1", getIdToken: async () => "token" } } }));
vi.mock("@/services/firebase", () => ({ db: {} }));
vi.mock("@/lib/db/firestore", () => ({
  doc: (_db: unknown, table: string, id: string) => ({ table, id }),
  collection: (_db: unknown, table: string) => ({ table }),
  where: (field: string, _op: string, value: unknown) => ({ field, value }),
  limit: () => ({}),
  query: (collection: unknown, ...filters: unknown[]) => ({ collection, filters }),
  getDoc: async (ref: { id: string }) => ({
    id: ref.id, exists: () => Boolean(state.profile), data: () => state.profile,
  }),
  getDocs: async (q: { filters: { field?: string; value?: unknown }[] }) => {
    const matches = state.memberships.filter((row) =>
      q.filters.every((filter) => !filter.field || row[filter.field] === filter.value));
    return { empty: matches.length === 0, docs: matches.map((row) => ({ data: () => row })) };
  },
}));

import { getUserById } from "@/services/manage-users.service";

describe("studio-aware managed-user identity", () => {
  afterEach(() => vi.unstubAllGlobals());
  beforeEach(() => {
    state.profile = {
      userType: "company", status: "inactive", tenantId: "coaching-studio",
      fullName: "Shared Name", email: "user@example.com", companyName: "Old Company",
      associatedCompanyId: "old-company", associatedCompanyIds: ["old-company"],
      associatedProfessionalId: "old-professional",
    };
    state.memberships = [{
      userId: "user-1", tenantId: "training-studio", userType: "professional", status: "active",
      companyName: "Training Company", associatedCompanyId: "training-company", associatedProfessionalId: null,
    }, {
      userId: "user-1", tenantId: "coaching-studio", userType: "company", status: "inactive",
      companyName: "Old Company", associatedCompanyId: "old-company",
    }];
  });

  it("uses the requested active membership instead of the legacy profile role and associations", async () => {
    expect(await getUserById("user-1", "training-studio")).toMatchObject({
      tenantId: "training-studio", userType: "professional", status: "active",
      fullName: "Shared Name", companyName: "Training Company",
      associatedCompanyId: "training-company", associatedProfessionalId: null,
      associatedCompanyIds: undefined,
    });
  });

  it("returns no identity for missing or inactive memberships", async () => {
    expect(await getUserById("user-1", "coaching-studio")).toBeNull();
    expect(await getUserById("user-1", "recruitment-studio")).toBeNull();
    expect(await getUserById("user-1", "")).toBeNull();
  });

  it("preserves active superadmins and rejects inactive superadmins", async () => {
    state.profile = { userType: "superadmin", status: "active", tenantId: "platform", fullName: "Admin" };
    expect(await getUserById("user-1", "training-studio")).toMatchObject({
      userType: "superadmin", status: "active", tenantId: "platform",
    });
    state.profile.status = "inactive";
    expect(await getUserById("user-1", "training-studio")).toBeNull();
  });

  it("requests another user's membership from the authenticated scoped endpoint", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ({
      ok: true, json: async () => ({ user: {
        id: "company-1", userId: "company-1", tenantId: "training-studio",
        userType: "company", status: "active", fullName: "Company",
      } }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await getUserById("company-1", "training-studio")).toMatchObject({ userType: "company" });
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({
      action: "identity", tenantId: "training-studio", userId: "company-1",
    });
  });
});
