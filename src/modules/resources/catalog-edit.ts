import { createProgramFormValues } from "@/lib/validation/program.schema";
import { createEventFormValues } from "@/lib/validation/event.schema";
import { toDateInputValue, type ProgramRecord } from "@/types/program";
import type { EventRecord } from "@/types/event";

export function creatorEditHref(tenantId: string, type: "program" | "event", id: string): string {
  return `/${tenantId}/create-${type}?edit=${encodeURIComponent(id)}`;
}

export function programToCreatorForm(program: ProgramRecord) {
  return createProgramFormValues({
    id: program.id, tenantId: program.tenantId, tenantIds: [program.tenantId],
    competencyLevel: String(program.competencyLevel ?? 1), name: program.name,
    categoryId: program.categoryId ?? "", subCategoryId: program.subCategoryId ?? "",
    topicIds: program.topicIds ?? [], language: program.language, shortDescription: program.shortDescription,
    longDescription: program.longDescription, deliveryType: program.deliveryType,
    durationValue: String(program.durationValue), durationUnit: program.durationUnit,
    details: program.details, videoUrl: program.videoUrl ?? "", creditsRequired: String(program.creditsRequired),
    availableFrom: toDateInputValue(program.availableFrom), expiresAt: toDateInputValue(program.expiresAt),
    status: program.status, facilitatorName: program.facilitatorName ?? "",
    promoted: program.promotionStatus !== "none", promotionPackageId: program.promotionPackageId ?? "",
    promotionStatus: program.promotionStatus, listingPackageId: program.listingPackageId ?? "",
    listingStatus: program.listingStatus, published: program.publicationState === "published",
    visibility: program.visibility, ownershipScope: program.ownershipScope,
    ownerEntityId: program.ownerEntityId ?? "", catalogVisibility: program.catalogVisibility,
    publicationState: program.publicationState, thumbnailUrl: program.thumbnailUrl ?? "",
    thumbnailPath: program.thumbnailPath ?? "",
  });
}

export function eventToCreatorForm(event: EventRecord) {
  return createEventFormValues({
    id: event.id, tenantId: event.tenantId, tenantIds: [event.tenantId],
    competencyLevel: String(event.competencyLevel ?? 1), name: event.name,
    categoryId: event.categoryId ?? "", subCategoryId: event.subCategoryId ?? "",
    topicIds: event.topicIds ?? [], language: event.language, eventType: event.eventType,
    eventSource: event.eventSource, shortDescription: event.shortDescription, longDescription: event.longDescription,
    eventDate: event.eventDate ?? "", eventTime: event.eventTime ?? "",
    locationAddress: event.locationAddress, locationCity: event.locationCity, details: event.details,
    videoUrl: event.videoUrl ?? "", creditsRequired: String(event.creditsRequired), cost: String(event.cost ?? 0),
    status: event.status, promoted: event.promotionStatus !== "none",
    promotionPackageId: event.promotionPackageId ?? "", promotionStatus: event.promotionStatus,
    listingPackageId: event.listingPackageId ?? "", listingStatus: event.listingStatus,
    published: event.publicationState === "published", visibility: event.visibility,
    ownershipScope: event.ownershipScope, ownerEntityId: event.ownerEntityId ?? "",
    catalogVisibility: event.catalogVisibility, publicationState: event.publicationState,
    thumbnailUrl: event.thumbnailUrl ?? "", thumbnailPath: event.thumbnailPath ?? "",
  });
}
