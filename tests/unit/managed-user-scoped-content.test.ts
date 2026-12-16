import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getUserById: vi.fn(),
  listPrograms: vi.fn(),
  listEvents: vi.fn(),
  getDocs: vi.fn(),
}));
vi.mock("@/services/manage-users.service", () => ({
  getUserById: mocks.getUserById, listManagedUsersForCompany: vi.fn(),
}));
vi.mock("@/services/programs.service", () => ({ listPrograms: mocks.listPrograms }));
vi.mock("@/services/events.service", () => ({ listEvents: mocks.listEvents }));
vi.mock("@/services/firebase", () => ({ db: {} }));
vi.mock("@/lib/db/firestore", () => ({ collection: vi.fn(), getDocs: mocks.getDocs }));

import { getScopedPrograms } from "@/services/programs-scoped.service";
import { getScopedEvents } from "@/services/events-scoped.service";
import { getScopedAssessments } from "@/services/assessments-scoped.service";

const context = { userId: "professional", tenantId: "training-studio", role: "professional" as const };

describe("studio-aware scoped content", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUserById.mockResolvedValue({
      id: "professional", userType: "professional", associatedCompanyId: "training-company",
    });
    const records = ["training-company", "old-company"].map((id) => ({
      id, tenantId: "training-studio", ownershipScope: "company", ownerEntityId: id,
    }));
    mocks.listPrograms.mockResolvedValue(records);
    mocks.listEvents.mockResolvedValue(records);
    mocks.getDocs.mockResolvedValue({ docs: records.map((record) => ({
      id: record.id, data: () => ({ ...record, ownershipScope: "tenant" }),
    })) });
  });

  it.each([
    ["programs", getScopedPrograms],
    ["events", getScopedEvents],
    ["assessments", getScopedAssessments],
  ])("scopes %s to the membership's company", async (_label, load) => {
    const result = await load(context);
    expect(result.map((entry) => entry.id)).toEqual(["training-company"]);
    expect(mocks.getUserById).toHaveBeenCalledWith("professional", "training-studio");
  });

  it("does not use a caller-provided role that differs from the membership", async () => {
    mocks.getUserById.mockResolvedValue({ id: "professional", userType: "individual" });
    expect(await getScopedPrograms(context)).toEqual([]);
  });
});
