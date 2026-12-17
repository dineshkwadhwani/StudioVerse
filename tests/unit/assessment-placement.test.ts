import { describe, expect, it, vi } from "vitest";

vi.mock("@/services/firebase", () => ({ functions: {} }));

import { planAssessmentPlacement } from "@/services/assessments.service";

const selection = {
  isSuperAdmin: true,
  publish: true,
  promoted: true,
  promotionPackageId: "promotion-1",
  listingPackageId: "listing-1",
};

describe("assessment placement planning", () => {
  it("requests and approves both placements on an existing unplaced assessment", () => {
    expect(planAssessmentPlacement({
      ...selection,
      existing: { promotionStatus: "none", promotionPackageId: null, listingStatus: "none", listingPackageId: null },
    })).toEqual({
      promotionStatus: "promoted", listingStatus: "approved", approvePromotion: true, approveListing: true,
    });
  });

  it("preserves existing placements without reapproving or charging them", () => {
    const existing = {
      promotionStatus: "promoted" as const, promotionPackageId: "promotion-1",
      listingStatus: "approved" as const, listingPackageId: "listing-1",
    };
    expect(planAssessmentPlacement({ ...selection, existing })).toEqual({
      promotionStatus: "promoted", listingStatus: "approved", approvePromotion: false, approveListing: false,
    });
    expect(() => planAssessmentPlacement({ ...selection, existing, promoted: false })).toThrow("Existing promotion");
    expect(() => planAssessmentPlacement({ ...selection, existing, listingPackageId: "other" })).toThrow("Existing listing");
  });

  it("preserves pending placements instead of approving them during an unrelated edit", () => {
    expect(planAssessmentPlacement({
      ...selection,
      existing: {
        promotionStatus: "requested", promotionPackageId: "promotion-1",
        listingStatus: "requested", listingPackageId: "listing-1",
      },
    })).toEqual({
      promotionStatus: "requested", listingStatus: "requested", approvePromotion: false, approveListing: false,
    });
  });
});
