import { z } from "zod";

export const PROGRAM_DELIVERY_TYPES = ["course", "workshop", "cohort", "webinar", "masterclass", "self_learning"] as const;
export const PROGRAM_DURATION_UNITS = ["minutes", "hours", "days", "weeks", "months"] as const;
export const PROGRAM_OWNERSHIP_SCOPES = ["platform", "company", "professional"] as const;
export const PROGRAM_VISIBILITIES = ["public", "private"] as const;
export const PROGRAM_CATALOG_VISIBILITY = ["tenant_wide", "company_only", "professional_only"] as const;
export const PROGRAM_PUBLICATION_STATES = ["draft", "published", "pending_publication_review", "rejected_publication"] as const;
export const PROGRAM_STATUSES = ["draft", "published", "inactive", "archived"] as const;
export const PROGRAM_PROMOTION_STATUSES = ["none", "requested", "promoted"] as const;
export const PROGRAM_LISTING_STATUSES = ["none", "requested", "approved", "rejected"] as const;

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

export const programWriteSchema = z.object({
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
  shortDescription: z.string().trim(),
  longDescription: z.string().trim(),
  thumbnailUrl: optionalNullableUrl,
  thumbnailPath: optionalNullableString,
  deliveryType: z.enum(PROGRAM_DELIVERY_TYPES),
  durationValue: z.number().finite().nonnegative(),
  durationUnit: z.enum(PROGRAM_DURATION_UNITS),
  details: z.string().trim(),
  videoUrl: optionalNullableUrl,
  creditsRequired: z.number().finite().nonnegative(),
  availableFrom: optionalTimestampString,
  expiresAt: optionalTimestampString,
  status: z.enum(PROGRAM_STATUSES),
  facilitatorName: optionalNullableString,
  promoted: z.boolean(),
  promotionPackageId: optionalNullableString,
  promotionStatus: z.enum(PROGRAM_PROMOTION_STATUSES).optional().default("none"),
  listingPackageId: optionalNullableString,
  listingStatus: z.enum(PROGRAM_LISTING_STATUSES).optional().default("none"),
  visibility: z.enum(PROGRAM_VISIBILITIES).optional().default("public"),
  ownershipScope: z.enum(PROGRAM_OWNERSHIP_SCOPES),
  ownerEntityId: optionalNullableString,
  catalogVisibility: z.enum(PROGRAM_CATALOG_VISIBILITY),
  publicationState: z.enum(PROGRAM_PUBLICATION_STATES),
});

export type ProgramWriteInput = z.infer<typeof programWriteSchema>;

export function validateProgramBusinessRules(input: ProgramWriteInput): string[] {
  const issues: string[] = [];
  const isPublishing = input.status === "published" || input.publicationState === "published" ||
    input.publicationState === "pending_publication_review";
  const tenantIds = input.tenantIds && input.tenantIds.length > 0 ? input.tenantIds : [input.tenantId];

  if (!input.tenantId.trim()) {
    issues.push("tenantId is required.");
  }

  if (tenantIds.length === 0) {
    issues.push("At least one tenant is required.");
  }

  if ((input.ownershipScope === "platform") !== (input.ownerEntityId === null)) {
    issues.push("Programs must have a creator owner unless platform-owned.");
  }

  if (input.availableFrom && input.expiresAt && Date.parse(input.availableFrom) > Date.parse(input.expiresAt)) {
    issues.push("expiresAt must be later than or equal to availableFrom.");
  }

  if (input.promotionStatus === "requested" && !input.promotionPackageId) {
    issues.push("promotionPackageId is required when promotion is requested.");
  }

  if (input.promotionStatus === "promoted" && !input.promotionPackageId) {
    issues.push("promotionPackageId is required when promotion is approved.");
  }

  if (input.listingStatus === "requested" && !input.listingPackageId && input.ownershipScope !== "platform") {
    issues.push("listingPackageId is required when listing approval is requested.");
  }

  if (input.listingStatus === "approved" && !input.listingPackageId) {
    issues.push("listingPackageId is required when listing is approved.");
  }

  if (isPublishing) {
    if (!input.name.trim()) {
      issues.push("Program name is required to publish.");
    }
    if (!input.shortDescription.trim()) {
      issues.push("Short description is required to publish.");
    }
    if (!input.longDescription.trim()) {
      issues.push("Long description is required to publish.");
    }
    if (!input.details.trim()) {
      issues.push("Details are required to publish.");
    }
    if (!input.thumbnailUrl || !input.thumbnailPath) {
      issues.push("Thumbnail is required to publish.");
    }
    if (input.durationValue <= 0) {
      issues.push("Duration must be greater than zero to publish.");
    }
    if (input.status === "archived") {
      issues.push("Archived Programs cannot be published.");
    }
    if (input.publicationState === "rejected_publication") {
      issues.push("Rejected publication state is not supported in this epic.");
    }
  }

  return issues;
}

export function toFirestoreProgramData(input: ProgramWriteInput): Record<string, unknown> {
  const tenantIds = input.tenantIds && input.tenantIds.length > 0 ? input.tenantIds : [input.tenantId];
  const visibility = input.visibility ?? "public";
  const catalogVisibility = visibility === "private" ? "professional_only" : "tenant_wide";
  const publishedAt = input.status === "published" || input.publicationState === "published"
    ? new Date()
    : null;
  const archivedAt = input.status === "archived" ? new Date() : null;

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
    shortDescription: input.shortDescription.trim(),
    longDescription: input.longDescription.trim(),
    thumbnailUrl: input.thumbnailUrl,
    thumbnailPath: input.thumbnailPath,
    deliveryType: input.deliveryType,
    durationValue: input.durationValue,
    durationUnit: input.durationUnit,
    details: input.details.trim(),
    videoUrl: input.videoUrl,
    creditsRequired: input.creditsRequired,
    availableFrom: input.availableFrom ? new Date(input.availableFrom) : null,
    expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
    status: input.status,
    facilitatorName: input.facilitatorName,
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
    publishedAt,
    archivedAt,
  };
}
