import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getDoc: vi.fn(), getDocs: vi.fn(), where: vi.fn((...args: unknown[]) => args) }));
vi.mock("@/lib/db/firestore", () => ({
  doc: (_db: unknown, table: string, id: string) => ({ table, id }),
  collection: (_db: unknown, table: string) => table,
  query: (...args: unknown[]) => args,
  where: mocks.where,
  getDoc: mocks.getDoc,
  getDocs: mocks.getDocs,
}));
vi.mock("@/services/firebase", () => ({ db: {} }));
vi.mock("@/services/development-plans.service", () => ({}));
vi.mock("@/lib/auth/client", () => ({ auth: {} }));

import { getAssessmentLaunchPayload, getLatestAssessmentReportByAssignmentId } from "@/services/assessment-runtime.service";

beforeEach(() => {
  mocks.where.mockClear();
  mocks.getDoc.mockReset();
  mocks.getDocs.mockReset();
});

describe("assessment studio isolation", () => {
  it("does not launch an assignment from another studio", async () => {
    mocks.getDoc.mockResolvedValue({
      exists: () => true, id: "assignment",
      data: () => ({ tenantId: "coaching-studio", activityType: "assessment", activityId: "assessment" }),
    });
    await expect(getAssessmentLaunchPayload("assignment", "training-studio")).rejects.toThrow("this studio");
    expect(mocks.getDoc).toHaveBeenCalledTimes(1);
  });

  it("allows an assessment explicitly shared with the assignment's studio", async () => {
    mocks.getDoc.mockResolvedValueOnce({
      exists: () => true, id: "assignment",
      data: () => ({ tenantId: "training-studio", activityType: "assessment", activityId: "assessment" }),
    }).mockResolvedValueOnce({
      exists: () => true, id: "assessment",
      data: () => ({ tenantId: "coaching-studio", tenantIds: ["training-studio"], questionsPerAttempt: 1 }),
    });
    mocks.getDocs.mockResolvedValue({ docs: [{ id: "question", data: () => ({ isActive: true }) }] });
    const result = await getAssessmentLaunchPayload("assignment", "training-studio");
    expect(result.questions).toHaveLength(1);
  });

  it("only returns reports from the requested studio", async () => {
    mocks.getDocs.mockResolvedValue({
      empty: false,
      docs: [{ id: "report", data: () => ({ tenantId: "coaching-studio" }) }],
    });
    await expect(getLatestAssessmentReportByAssignmentId("assignment", "training-studio")).resolves.toBeNull();
    expect(mocks.where).toHaveBeenCalledWith("tenantId", "==", "training-studio");
  });
});
