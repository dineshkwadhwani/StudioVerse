import { describe, expect, it } from "vitest";
import { canEditCreatorRecord } from "@/lib/content/creator-ownership";
import { normalizeProgramForm } from "@/lib/validation/program.schema";
import { creatorEditHref, eventToCreatorForm, programToCreatorForm } from "@/modules/resources/catalog-edit";
import type { ProgramRecord } from "@/types/program";
import type { EventRecord } from "@/types/event";

const owner = { tenantId: "training-studio", createdBy: "user-1", ownerEntityId: "user-1", ownershipScope: "professional" };

describe("creator catalog editing", () => {
  it("routes edits to the selected studio and encodes the resource id", () => {
    expect(creatorEditHref("training-studio", "program", "id/1?x")).toBe("/training-studio/create-program?edit=id%2F1%3Fx");
    expect(creatorEditHref("training-studio", "event", "id-2")).toBe("/training-studio/create-event?edit=id-2");
  });

  it("only offers an editor to the same-studio creator and matching owner role", () => {
    expect(canEditCreatorRecord(owner, "training-studio", "user-1", "professional")).toBe(true);
    expect(canEditCreatorRecord(owner, "coaching-studio", "user-1", "professional")).toBe(false);
    expect(canEditCreatorRecord(owner, "training-studio", "other", "professional")).toBe(false);
    expect(canEditCreatorRecord(owner, "training-studio", "user-1", "company")).toBe(false);
    expect(canEditCreatorRecord({ ...owner, ownerEntityId: "other" }, "training-studio", "user-1", "professional")).toBe(false);
  });

  it("keeps ids, private visibility and existing placement details in edit forms", () => {
    const shared = {
      ...owner, id: "resource", tenantIds: [owner.tenantId], name: "Title", competencyLevel: 1,
      shortDescription: "Summary", longDescription: "Details", creditsRequired: 5, language: "en",
      status: "published", publicationState: "published", visibility: "private", catalogVisibility: "professional_only",
      promoted: false, promotionStatus: "none", promotionPackageId: null, listingStatus: "none", listingPackageId: null,
      createdAt: null, updatedAt: null, publishedAt: null, archivedAt: null,
    };
    const program = programToCreatorForm({ ...shared, topicIds: ["topic-1"], deliveryType: "course", durationValue: 1, durationUnit: "hours", details: "Details", availableFrom: null, expiresAt: null } as ProgramRecord);
    const event = eventToCreatorForm({ ...shared, eventType: "webinar", eventSource: "studioverse_manager", eventDate: "2027-01-01", eventTime: "10:00", locationAddress: "Online", locationCity: "Online", details: "Details", cost: 0 } as EventRecord);
    for (const form of [program, event]) {
      expect(form).toMatchObject({ id: "resource", tenantId: "training-studio", visibility: "private", published: true, creditsRequired: "5", promotionStatus: "none", listingStatus: "none" });
    }
    expect(normalizeProgramForm({ ...program, creditsRequired: "2" }, "publish").topicIds).toEqual(["topic-1"]);
  });
});
