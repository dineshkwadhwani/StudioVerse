import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  assignmentId: "",
  launch: vi.fn(),
  report: vi.fn(),
}));

vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useState: (initial: unknown) => [initial, vi.fn()],
  useEffect: (effect: () => void) => effect(),
  useMemo: (factory: () => unknown) => factory(),
}));
vi.mock("next/navigation", () => ({
  useParams: () => ({ assignmentId: mocks.assignmentId }),
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({ default: () => null }));
vi.mock("@/hooks/useTenant", () => ({ useTenant: () => ({ id: "training-studio" }) }));
vi.mock("@/services/assessment-runtime.service", () => ({
  getAssessmentLaunchPayload: mocks.launch,
  getLatestAssessmentReportByAssignmentId: mocks.report,
  saveAssessmentCompletion: vi.fn(),
  getAssessmentReportRecommendations: vi.fn(),
}));
vi.mock("@/lib/auth/client", () => ({
  auth: {},
  onAuthStateChanged: () => () => {},
}));
vi.mock("@/modules/activities/components/DetailModal", () => ({ default: () => null }));
vi.mock("@/modules/assessments/quiz-runners", () => ({ getQuizRunner: vi.fn() }));

import AssessmentLaunchPage from "@/modules/assessments/pages/AssessmentLaunchPage";
import AssessmentReportPage from "@/modules/assessments/pages/AssessmentReportPage";

beforeEach(() => {
  mocks.launch.mockReset().mockReturnValue(new Promise(() => {}));
  mocks.report.mockReset().mockReturnValue(new Promise(() => {}));
});

describe("assessment assignment route parameters", () => {
  it.each(["training-studio::assigner::operation", "legacy%3Aid"])(
    "loads the launch and report using the original assignment ID %s",
    (assignmentId) => {
      mocks.assignmentId = encodeURIComponent(assignmentId);

      AssessmentLaunchPage();
      AssessmentReportPage();

      expect(mocks.launch).toHaveBeenCalledWith(assignmentId, "training-studio");
      expect(mocks.report).toHaveBeenCalledWith(assignmentId, "training-studio");
    },
  );
});
