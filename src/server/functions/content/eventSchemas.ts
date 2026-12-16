import { z } from "zod";

export const EVENT_OWNERSHIP_SCOPES = ["platform", "company", "professional"] as const;
export const EVENT_VISIBILITIES = ["public", "private"] as const;
export const EVENT_CATALOG_VISIBILITY = ["tenant_wide", "company_only", "professional_only"] as const;
export const EVENT_TYPES = ["classroom_session", "casual_meeting", "webinar", "workshop"] as const;
export const EVENT_SOURCES = ["studioverse_manager", "external"] as const;
export const EVENT_PUBLICATION_STATES = ["draft", "published", "pending_publication_review", "rejected_publication"] as const;
export const EVENT_STATUSES = ["draft", "published", "inactive", "archived", "cancelled"] as const;
export const EVENT_PROMOTION_STATUSES = ["none", "requested", "promoted"] as const;
export const EVENT_LISTING_STATUSES = ["none", "requested", "approved", "rejected"] as const;

const optionalNullableString = z.string().trim().nullable().optional().transform((value) => {
  const normalized = value?.trim() ?? "";
  return normalized ? normalized : null;
});

const optionalNullableUrl = z.string().trim().nullable().optional().transform((value) => {
  const normalized = value?.trim() ?? "";
  return normalized ? normalized : null;
}).refine((value) => value === null || /^https?:\/\//i.test(value), {
  message: "Expected an http(s) URL.",
});

const optionalTimestampString = z.string().trim().nullable().optional().transform((value) => {
  const normalized = value?.trim() ?? "";
  return normalized ? normalized : null;
}).refine((value) => value === null || !Number.isNaN(Date.parse(value)), {
  message: "Expected an ISO datetime string.",
});

export const eventWriteSchema = z.object({
  id: z.string().trim().optional(),
  tenantId: z.string().trim().min(1, "tenantId is required."),
  tenantIds: z.array(z.string().trim().min(1)).optional().default([]),
  competencyLevel: z.number().int().min(1).max(5).optional().default(1),
  name: z.string().trim(),
  categoryId: optionalNullableString,
  categoryName: optionalNullableString,
  subCategoryId: optionalNullableString,
  subCategoryName: optionalNullableString,
  topicIds: z.array(z.string().trim()).optional().default([]),
  eventType: z.enum(EVENT_TYPES),
  eventSource: z.enum(EVENT_SOURCES).optional().default("studioverse_manager"),
  shortDescription: z.string().trim(),
  longDescription: z.string().trim(),
  thumbnailUrl: optionalNullableUrl,
  thumbnailPath: optionalNullableString,
  eventDate: optionalNullableString,
  eventTime: optionalNullableString,
  eventDateTime: optionalTimestampString,
  locationAddress: z.string().trim(),
  locationCity: z.string().trim(),
  details: z.string().trim(),
  videoUrl: optionalNullableUrl,
  creditsRequired: z.number().finite().nonnegative(),
  cost: z.number().finite().nonnegative(),
  status: z.enum(EVENT_STATUSES),
  promoted: z.boolean(),
  promotionPackageId: optionalNullableString,
  promotionStatus: z.enum(EVENT_PROMOTION_STATUSES).optional().default("none"),
  listingPackageId: optionalNullableString,
  listingStatus: z.enum(EVENT_LISTING_STATUSES).optional().default("none"),
  visibility: z.enum(EVENT_VISIBILITIES).optional().default("public"),
  ownershipScope: z.enum(EVENT_OWNERSHIP_SCOPES),
  ownerEntityId: optionalNullableString,
  catalogVisibility: z.enum(EVENT_CATALOG_VISIBILITY),
  publicationState: z.enum(EVENT_PUBLICATION_STATES),
});

export type EventWriteInput = z.infer<typeof eventWriteSchema>;

export function validateEventBusinessRules(input: EventWriteInput): string[] {
  const issues: string[] = [];
  const isPublishing = input.status === "published" || input.publicationState === "published";
  const tenantIds = input.tenantIds && input.tenantIds.length > 0 ? input.tenantIds : [input.tenantId];

  if (!input.tenantId.trim()) {
    issues.push("tenantId is required.");
  }

  if (tenantIds.length === 0) {
    issues.push("At least one tenant is required.");
  }

  // Future extension point for company/professional event ownership.
  if (input.ownershipScope !== "platform") {
    issues.push("Only platform-owned Events are supported in this epic.");
  }

  if (input.ownerEntityId !== null) {
    issues.push("ownerEntityId must be null for platform-owned Events.");
  }

  if (isPublishing) {
    if (!input.name.trim()) {
      issues.push("Event name is required to publish.");
    }
    if (!input.shortDescription.trim()) {
      issues.push("Short description is required to publish.");
    }
    if (!input.longDescription.trim()) {
      issues.push("Long description is required to publish.");
    }
    if (!input.eventDate) {
      issues.push("Event date is required to publish.");
    }
    if (!input.eventTime) {
      issues.push("Event time is required to publish.");
    }
    if (!input.locationAddress.trim()) {
      issues.push("Location address is required to publish.");
    }
    if (!input.locationCity.trim()) {
      issues.push("Location city is required to publish.");
    }
    if (!input.eventDateTime) {
      issues.push("A valid eventDateTime is required to publish.");
    }
    if (input.status === "archived" || input.status === "cancelled") {
      issues.push("Archived or cancelled Events cannot be published.");
    }
  }

  if (input.promotionStatus === "requested" && !input.promotionPackageId) {
    issues.push("promotionPackageId is required when promotion is requested.");
  }

  if (input.promotionStatus === "promoted" && !input.promotionPackageId) {
    issues.push("promotionPackageId is required when promotion is approved.");
  }

  if (input.listingStatus === "requested" && !input.listingPackageId) {
    issues.push("listingPackageId is required when listing approval is requested.");
  }

  if (input.listingStatus === "approved" && !input.listingPackageId) {
    issues.push("listingPackageId is required when listing is approved.");
  }

  return issues;
}

export function toFirestoreEventData(input: EventWriteInput): Record<string, unknown> {
  const tenantIds = input.tenantIds && input.tenantIds.length > 0 ? input.tenantIds : [input.tenantId];
  const visibility = input.visibility ?? "public";
  const catalogVisibility = visibility === "private" ? "professional_only" : "tenant_wide";
  const isPublished = input.status === "published" && input.publicationState === "published";
  const isArchived = input.status === "archived";
  const isCancelled = input.status === "cancelled";

  return {
    tenantId: input.tenantId,
    tenantIds,
    competencyLevel: input.competencyLevel,
    name: input.name.trim(),
    categoryId: input.categoryId,
    categoryName: input.categoryName,
    subCategoryId: input.subCategoryId,
    subCategoryName: input.subCategoryName,
    topicIds: input.topicIds ?? [],
    eventType: input.eventType,
    eventSource: input.eventSource,
    shortDescription: input.shortDescription.trim(),
    longDescription: input.longDescription.trim(),
    thumbnailUrl: input.thumbnailUrl,
    thumbnailPath: input.thumbnailPath,
    eventDate: input.eventDate,
    eventTime: input.eventTime,
    eventDateTime: input.eventDateTime ? new Date(input.eventDateTime) : null,
    locationAddress: input.locationAddress.trim(),
    locationCity: input.locationCity.trim(),
    details: input.details.trim(),
    videoUrl: input.videoUrl,
    creditsRequired: input.creditsRequired,
    cost: input.cost,
    status: input.status,
    promoted: input.promotionStatus === "promoted",
    promotionPackageId: input.promotionStatus === "none" ? null : input.promotionPackageId,
    promotionStatus: input.promotionStatus,
    listingPackageId: input.listingStatus === "none" ? null : input.listingPackageId,
    listingStatus: input.listingStatus,
    visibility,
    ownershipScope: input.ownershipScope,
    ownerEntityId: input.ownerEntityId,
    catalogVisibility,
    publicationState: input.publicationState,
    publishedAt: isPublished ? new Date() : null,
    archivedAt: isArchived ? new Date() : null,
    cancelledAt: isCancelled ? new Date() : null,
  };
}
