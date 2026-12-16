import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = { id: string; data: Record<string, unknown> };
const state = vi.hoisted(() => ({
  users: [] as Row[],
  memberships: {} as Record<string, Record<string, unknown> | null>,
  writes: [] as Array<{ table: string; id: string; data: Record<string, unknown> }>,
  nextId: 0,
}));

vi.mock("@/services/firebase", () => ({ db: {} }));
vi.mock("@/lib/auth/client", () => ({
  auth: { currentUser: { uid: "company", getIdToken: async () => "token" } },
}));
vi.mock("@/services/notification.service", () => ({ sendNotificationEmail: vi.fn() }));
vi.mock("@/services/manage-users.service", () => ({
  getUserById: async (id: string, tenantId: string) => state.memberships[`${tenantId}:${id}`] ?? null,
  listManagedUsersForCompany: async () => [],
  listManagedUsersForProfessional: async () => [],
  listProfessionalsForCoachDropdown: async () => [],
}));
vi.mock("@/lib/db/firestore", () => ({
  collection: (_db: unknown, table: string) => ({ table }),
  doc: (dbOrCollection: { table?: string }, table?: string, id?: string) =>
    dbOrCollection.table
      ? { table: dbOrCollection.table, id: `generated-${++state.nextId}` }
      : { table, id },
  where: (field: string, _op: string, value: unknown) => ({ field, value }),
  query: (collection: { table: string }, ...filters: unknown[]) => ({ ...collection, filters }),
  serverTimestamp: () => "timestamp",
  getDocs: async (q: { table: string; filters?: Array<{ field: string; value: unknown }> }) => {
    let rows: Row[] = [];
    if (q.table === "users") rows = state.users;
    if (q.table === "cohortMembers") rows = state.writes.filter((w) => w.table === "cohortMembers");
    const docs = rows.filter((row) => (q.filters ?? []).every((f) => row.data[f.field] === f.value))
      .map((row) => ({ id: row.id, data: () => row.data, ref: { id: row.id, table: q.table } }));
    return { docs, empty: docs.length === 0 };
  },
  getDoc: async (ref: { table: string; id: string }) => {
    const row = ref.table === "users" ? state.users.find((item) => item.id === ref.id)
      : state.writes.find((item) => item.table === ref.table && item.id === ref.id);
    return { id: ref.id, exists: () => Boolean(row), data: () => row?.data };
  },
  writeBatch: () => ({
    set: (ref: { table: string; id: string }, data: Record<string, unknown>) => state.writes.push({ ...ref, data }),
    update: vi.fn(), delete: vi.fn(), commit: async () => undefined,
  }),
  setDoc: vi.fn(), updateDoc: vi.fn(),
}));

import { getCohortAssignmentPayload, saveCohort, searchIndividualsForCohort } from "@/services/cohorts.service";

const individual = {
  id: "secondary", userId: "secondary", tenantId: "training-studio", userType: "individual", status: "active",
  fullName: "Secondary Member", email: "member@example.com", phoneE164: "+919876543210",
  associatedCompanyId: "company", firstName: "Secondary", lastName: "Member",
};
const input = {
  tenantId: "training-studio", creatorUserId: "company", creatorRole: "company" as const,
  name: "Team", existingIndividualIds: ["existing"],
  newIndividuals: [{ firstName: "Secondary", lastName: "Member", email: "MEMBER@example.com", phoneE164: "9876543210" }],
};

describe("cohort secondary-studio lookups", () => {
  afterEach(() => vi.unstubAllGlobals());
  beforeEach(() => {
    state.users = [
      { id: "secondary", data: { tenantId: "coaching-studio", email: individual.email, phoneE164: individual.phoneE164 } },
      { id: "existing", data: { tenantId: "training-studio", email: "existing@example.com" } },
    ];
    state.memberships = { "training-studio:secondary": { ...individual } };
    state.writes = [];
    state.nextId = 0;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const request = JSON.parse(String(init.body));
      state.writes.push({ table: "cohorts", id: "saved", data: {
        tenantId: request.tenantId, companyId: "company", name: request.name, professionalId: request.professionalId,
      } });
      for (const invite of request.newInvitations) state.writes.push({
        table: "invitations", id: invite.id, data: { ...invite, tenantId: request.tenantId, status: "pending" },
      });
      for (const id of request.memberIds) state.writes.push({
        table: "cohortMembers", id: `row-${id}`, data: { cohortId: "saved", individualUserId: id },
      });
      return { ok: true, json: async () => ({ cohortId: "saved", previousMemberIds: [] }) };
    }));
  });

  it("uses an active secondary-studio individual instead of creating an invitation", async () => {
    await saveCohort(input);
    expect(state.writes.filter((row) => row.table === "invitations")).toEqual([]);
    expect(state.writes.filter((row) => row.table === "cohortMembers").map((row) => row.data.individualUserId))
      .toEqual(["existing", "secondary"]);
  });

  it("does not match another studio or an inactive membership", async () => {
    state.memberships["training-studio:secondary"] = null;
    const detail = await saveCohort(input);
    expect(state.writes.filter((row) => row.table === "invitations")).toHaveLength(1);
    expect(state.writes.filter((row) => row.table === "cohortMembers").map((row) => row.data.individualUserId))
      .not.toContain("secondary");
    expect(detail.members).toMatchObject([{ isPending: true }]);
  });

  it("sends a secondary member to the trusted atomic save without writing the shared profile", async () => {
    state.memberships["training-studio:coach"] = {
      id: "coach", tenantId: "training-studio", userType: "professional", status: "active", associatedCompanyId: "company",
    };
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const request = JSON.parse(String(init.body));
      state.writes.push({ table: "cohorts", id: "saved", data: {
        tenantId: request.tenantId, companyId: "company", name: request.name, professionalId: request.professionalId,
      } });
      for (const id of request.memberIds) state.writes.push({
        table: "cohortMembers", id: `row-${id}`, data: { cohortId: "saved", individualUserId: id },
      });
      return { ok: true, json: async () => ({ cohortId: "saved", previousMemberIds: [] }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    await saveCohort({ ...input, professionalId: "coach" });
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toMatchObject({
      tenantId: "training-studio", professionalId: "coach", memberIds: ["existing", "secondary"],
      newInvitations: [],
    });
    expect(state.writes.filter((row) => row.table === "users")).toEqual([]);
  });

  it("finds secondary members only through the requested studio and company scope", async () => {
    const args = { role: "professional" as const, tenantId: "training-studio", professionalId: "coach", companyId: "company", searchTerm: individual.email };
    expect(await searchIndividualsForCohort(args)).toMatchObject([{ id: "secondary", tenantId: "training-studio" }]);
    expect(await searchIndividualsForCohort({ ...args, companyId: "other" })).toEqual([]);
    expect(await searchIndividualsForCohort({ ...args, tenantId: "coaching-studio" })).toEqual([]);
  });

  it("does not include pending invitations in activity assignments", async () => {
    const userId = "22222222-2222-4222-8222-222222222222";
    state.users.push({ id: userId, data: { tenantId: "training-studio", fullName: "Member" } });
    state.writes.push(
      { table: "cohorts", id: "cohort", data: {
        tenantId: "training-studio", companyId: "company", professionalId: "coach", name: "Team", status: "active",
      } },
      { table: "cohortMembers", id: "claimed", data: { cohortId: "cohort", individualUserId: userId } },
      { table: "cohortMembers", id: "pending", data: { cohortId: "cohort", individualUserId: "invitation-id" } },
      { table: "invitations", id: "invitation-id", data: { tenantId: "training-studio", status: "pending", fullName: "Invited" } },
    );
    await expect(getCohortAssignmentPayload({ tenantId: "training-studio", cohortId: "cohort", role: "company", actorUserId: "company" }))
      .rejects.toThrow("at least 2");
  });
});
