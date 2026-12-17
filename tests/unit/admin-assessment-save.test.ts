import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactNode } from "react";

const mocks = vi.hoisted(() => ({
  stateIndex: 0,
  setters: Array.from({ length: 28 }, () => vi.fn()),
  wallet: vi.fn(),
  save: vi.fn(),
  plan: vi.fn(),
}));

vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useState: (initial: unknown) => {
    const index = mocks.stateIndex++;
    const overrides: Record<number, unknown> = {
      4: true,
      5: {
        ...(initial as object),
        id: "assessment",
        tenantId: "training-studio",
        tenantIds: ["training-studio"],
        name: "Assessment",
        status: "published",
        promoted: true,
        promotionPackageId: "promotion",
        listingPackageId: "listing",
      },
      7: [{ questionText: "Question", options: [], correctAnswers: [] }],
      8: 1,
      24: [{ id: "promotion", name: "Promotion", costCredits: 5 }],
    };
    return [index in overrides ? overrides[index] : initial, mocks.setters[index]];
  },
  useEffect: () => {},
  useMemo: (factory: () => unknown) => factory(),
}));
vi.mock("@/lib/db/firestore", () => ({
  collection: vi.fn(),
  getDocs: vi.fn().mockResolvedValue({ docs: [] }),
  orderBy: vi.fn(),
  query: vi.fn(),
  where: vi.fn(),
}));
vi.mock("@/services/firebase", () => ({ db: {} }));
vi.mock("@/services/wallet.service", () => ({ getWalletByUserAndTenant: mocks.wallet }));
vi.mock("@/services/assessments.service", () => ({
  planAssessmentPlacement: mocks.plan,
  saveAssessmentDefinition: mocks.save,
  uploadAssessmentImage: vi.fn(),
}));
vi.mock("@/services/programPromotionRequests.service", () => ({
  approveAssessmentPromotionRequest: vi.fn(),
  chargePromotionRequestOnSubmission: vi.fn(),
  denyAssessmentPromotionRequest: vi.fn(),
}));
vi.mock("@/services/listingRequests.service", () => ({ approveListingRequest: vi.fn() }));
vi.mock("@/services/promotionPackages.service", () => ({ listActivePromotionPackagesForTenant: vi.fn() }));
vi.mock("@/services/listingPackages.service", () => ({ listActiveListingPackagesForTenant: vi.fn() }));
vi.mock("@/services/categories.service", () => ({ listCategories: vi.fn(), listSubCategories: vi.fn(), listTopics: vi.fn() }));
vi.mock("@/services/languages.service", () => ({ listLanguages: vi.fn() }));
vi.mock("@/services/tenant-competency.service", () => ({ getTenantCompetencyFrameworkDetails: vi.fn() }));
vi.mock("@/lib/auth/client", () => ({ auth: { currentUser: { uid: "operator" } } }));

import AssessmentsSection from "@/modules/admin/AssessmentsSection";

function findSaveButton(node: ReactNode): (() => Promise<void>) | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findSaveButton(child);
      if (found) return found;
    }
  } else if (isValidElement<{ children?: ReactNode; onClick?: () => Promise<void> }>(node)) {
    if (node.type === "button" && node.props.children === "Save Assessment") return node.props.onClick;
    return findSaveButton(node.props.children);
  }
  return undefined;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.stateIndex = 0;
  mocks.save.mockResolvedValue(undefined);
  mocks.plan.mockReturnValue({
    promotionStatus: "promoted", listingStatus: "approved", approvePromotion: false, approveListing: false,
  });
  vi.stubGlobal("window", {});
  vi.stubGlobal("sessionStorage", { getItem: () => "company" });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("assessment editor wallet checks", () => {
  it("saves as superadmin despite a previous company session role", async () => {
    const save = findSaveButton(AssessmentsSection({ isSuperAdmin: true }));
    expect(save).toBeDefined();
    await save?.();

    expect(mocks.wallet).not.toHaveBeenCalled();
    expect(mocks.plan).toHaveBeenCalledWith(expect.objectContaining({ isSuperAdmin: true }));
    expect(mocks.save).toHaveBeenCalledOnce();
  });

  it("surfaces a company wallet lookup failure without saving", async () => {
    mocks.wallet.mockRejectedValue(new Error("Wallet unavailable."));
    const save = findSaveButton(AssessmentsSection({ isSuperAdmin: false }));
    expect(save).toBeDefined();
    await save?.();

    expect(mocks.wallet).toHaveBeenCalledWith({ userId: "operator", tenantId: "training-studio" });
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.setters[15]).toHaveBeenCalledWith("Unable to verify wallet. Please try again.");
    expect(mocks.setters[13]).toHaveBeenLastCalledWith(false);
  });

  it("continues to block insufficient credits for a company", async () => {
    mocks.wallet.mockResolvedValue({ availableCoins: 2 });
    const save = findSaveButton(AssessmentsSection({ isSuperAdmin: false }));
    expect(save).toBeDefined();
    await save?.();

    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.setters[15]).toHaveBeenCalledWith("Not enough credits. Required: 5, Available: 2.");
  });
});
