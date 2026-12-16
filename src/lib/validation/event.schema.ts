import { z } from "zod";
import {
  DEFAULT_EVENT_FORM_VALUES,
  EVENT_CATALOG_VISIBILITY,
  EVENT_OWNERSHIP_SCOPES,
  EVENT_PUBLICATION_STATES,
  EVENT_SOURCES,
  EVENT_STATUSES,
  EVENT_TYPES,
  EVENT_VISIBILITIES,
  type EventFormValues,
  type EventSaveMode,
  type EventWriteInput,
} from "@/types/event";

// ---------------------------------------------------------------------------
// Shared refiners
// ---------------------------------------------------------------------------
const optionalTrimmedString = z.string().trim().transform((v) => v || "");
const optionalNullableUrl = z
  .string()
  .trim()
  .transform((v) => v || "")
  .refine(
    (v) => !v || /^https?:\/\//i.test(v),
    "Enter a valid URL starting with http:// or https://",
  )
  .transform((v) => v || null);

// ---------------------------------------------------------------------------
// Zod form schema
// ---------------------------------------------------------------------------
export const eventFormSchema = z.object({
  id: z.string().trim().optional(),
  tenantId: z.string().trim(),
  tenantIds: z.array(z.string().trim()).default([]),
  competencyLevel: z.string().trim().default("1"),
  name: optionalTrimmedString,
  categoryId: z.string().trim(),
  subCategoryId: z.string().trim(),
  eventType: z.enum(EVENT_TYPES),
  eventSource: z.enum(EVENT_SOURCES),
  shortDescription: optionalTrimmedString,
  longDescription: optionalTrimmedString,
  eventDate: z.string().trim(),
  eventTime: z.string().trim(),
  locationAddress: optionalTrimmedString,
  locationCity: optionalTrimmedString,
  details: optionalTrimmedString,
  videoUrl: z.string().trim(),
  creditsRequired: z.string().trim(),
  cost: z.string().trim(),
  status: z.enum(EVENT_STATUSES),
  promoted: z.boolean(),
  promotionPackageId: z.string().trim(),
  promotionStatus: z.enum(["none", "requested", "promoted"]),
  listingPackageId: z.string().trim(),
  listingStatus: z.enum(["none", "requested", "approved", "rejected"]),
  published: z.boolean(),
  visibility: z.enum(EVENT_VISIBILITIES),
  ownershipScope: z.enum(EVENT_OWNERSHIP_SCOPES),
  ownerEntityId: z.string().trim(),
  catalogVisibility: z.enum(EVENT_CATALOG_VISIBILITY),
  publicationState: z.enum(EVENT_PUBLICATION_STATES),
  thumbnailUrl: z.string().trim(),
  thumbnailPath: z.string().trim(),
  topicIds: z.array(z.string()).default([]),
  language: z.string().trim().default("en"),
});

export type EventFormErrors = Partial<Record<keyof EventFormValues | "form", string>>;

// ---------------------------------------------------------------------------
// Helper: combine date + time → ISO datetime string
// ---------------------------------------------------------------------------
function toEventDateTime(date: string, time: string): string | null {
  if (!date || !time) {
    return null;
  }
  const iso = `${date}T${time}:00`;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed.toISOString();
}

// ---------------------------------------------------------------------------
// Normalise: EventFormValues → EventWriteInput
// ---------------------------------------------------------------------------
export function normalizeEventForm(
  values: EventFormValues,
  mode: EventSaveMode,
  isSuperAdmin?: boolean,
): EventWriteInput {
  void mode;
  const parsed = eventFormSchema.parse(values);
  const creditsRequired = parsed.creditsRequired ? Number(parsed.creditsRequired) : 0;
  const cost = parsed.cost ? Number(parsed.cost) : 0;
  const competencyLevel = parsed.competencyLevel ? Number(parsed.competencyLevel) : 1;

  const isPublicVisibility = parsed.visibility === "public";
  const hasListingRequest = parsed.published && isPublicVisibility && Boolean(parsed.listingPackageId);
  // Private published events are available for assignment immediately without approval.
  // Public published events go to superadmin auto-approval or pending review queue.
  const publicationState = parsed.published
    ? (isSuperAdmin || !isPublicVisibility ? "published" : "pending_publication_review")
    : "draft";
  const status = parsed.published && (isSuperAdmin || !isPublicVisibility) ? "published" : "draft";
  const listingStatus = parsed.published && isPublicVisibility
    ? (isSuperAdmin ? "approved" : "requested")
    : "none";
  const catalogVisibility = parsed.visibility === "private" ? "professional_only" : "tenant_wide";
  const hasPromotionRequest = parsed.promoted && Boolean(parsed.promotionPackageId);
  // Superadmins bypass the approval queue — their promotions are auto-approved
  const promotionStatus = hasPromotionRequest ? (isSuperAdmin ? "promoted" : "requested") : "none";

  const eventDate = parsed.eventDate || null;
  const eventTime = parsed.eventTime || null;
  const eventDateTime = toEventDateTime(parsed.eventDate, parsed.eventTime);

  return {
    id: parsed.id,
    tenantId: parsed.tenantId,
    tenantIds: parsed.tenantIds,
    competencyLevel: Number.isFinite(competencyLevel) && competencyLevel >= 1 && competencyLevel <= 5 ? competencyLevel : 1,
    name: parsed.name,
    categoryId: parsed.categoryId || null,
    categoryName: null,
    subCategoryId: parsed.subCategoryId || null,
    subCategoryName: null,
    language: parsed.language,
    eventType: parsed.eventType,
    eventSource: parsed.eventSource,
    shortDescription: parsed.shortDescription,
    longDescription: parsed.longDescription,
    thumbnailUrl: parsed.thumbnailUrl || null,
    thumbnailPath: parsed.thumbnailPath || null,
    eventDate,
    eventTime,
    eventDateTime,
    locationAddress: parsed.locationAddress,
    locationCity: parsed.locationCity,
    details: parsed.details,
    videoUrl: parsed.videoUrl ? optionalNullableUrl.parse(parsed.videoUrl) : null,
    creditsRequired,
    cost,
    status,
    promoted: hasPromotionRequest && isSuperAdmin ? true : false,
    promotionPackageId: hasPromotionRequest ? parsed.promotionPackageId : null,
    promotionStatus,
    listingPackageId: hasListingRequest ? parsed.listingPackageId : null,
    listingStatus,
    visibility: parsed.visibility,
    ownershipScope: parsed.ownershipScope,
    ownerEntityId: parsed.ownerEntityId || null,
    catalogVisibility,
    publicationState,
  };
}

// ---------------------------------------------------------------------------
// Client-side validation
// ---------------------------------------------------------------------------
export function validateEventForm(
  values: EventFormValues,
  mode: EventSaveMode,
  options?: { hasSelectedThumbnail?: boolean; isSuperAdmin?: boolean },
): EventFormErrors {
  void mode;
  const errors: EventFormErrors = {};

  const tenantId = values.tenantId.trim();
  const tenantIds = Array.isArray(values.tenantIds) ? values.tenantIds.filter((value) => value.trim()) : [];
  const name = values.name.trim();
  const competencyLevel = values.competencyLevel.trim();
  const shortDescription = values.shortDescription.trim();
  const longDescription = values.longDescription.trim();
  const locationAddress = values.locationAddress.trim();
  const locationCity = values.locationCity.trim();
  const creditsRequired = values.creditsRequired.trim();
  const cost = values.cost.trim();

  if (!tenantId || tenantIds.length === 0) {
    errors.tenantId = "Select a tenant.";
  }

  if (competencyLevel) {
    const numericLevel = Number(competencyLevel);
    if (!Number.isInteger(numericLevel) || numericLevel < 1 || numericLevel > 5) {
      errors.competencyLevel = "Competency level must be between 1 and 5.";
    }
  }

  if (!name) {
    errors.name = "Event name is required.";
  }

  // Publish requires additional fields (E3 §12.1 / §14)
  if (values.published) {
    if (!shortDescription) {
      errors.shortDescription = "Short description is required to publish.";
    }
    if (!longDescription) {
      errors.longDescription = "Long description is required to publish.";
    }
    if (!values.eventDate.trim()) {
      errors.eventDate = "Event date is required to publish.";
    }
    if (!values.eventTime.trim()) {
      errors.eventTime = "Event time is required to publish.";
    }
    if (!locationAddress) {
      errors.locationAddress = "Location address is required to publish.";
    }
    if (!locationCity) {
      errors.locationCity = "Location city is required to publish.";
    }
    if (
      !options?.hasSelectedThumbnail &&
      (!values.thumbnailUrl.trim() || !values.thumbnailPath.trim())
    ) {
      errors.thumbnailUrl = "Thumbnail is required to publish.";
    }
  }

  // Date + time coherence
  if (values.eventDate.trim() && Number.isNaN(Date.parse(`${values.eventDate}T00:00:00`))) {
    errors.eventDate = "Event date is not a valid date.";
  }
  if (values.eventTime.trim() && !/^\d{2}:\d{2}$/.test(values.eventTime.trim())) {
    errors.eventTime = "Event time must be in HH:MM format.";
  }
  if (values.eventDate.trim() && values.eventTime.trim()) {
    const combined = toEventDateTime(values.eventDate.trim(), values.eventTime.trim());
    if (!combined) {
      errors.eventDate = "Event date and time do not form a valid date/time.";
    }
  }

  // URL validation
  if (values.videoUrl.trim() && !/^https?:\/\//i.test(values.videoUrl.trim())) {
    errors.videoUrl = "Enter a valid URL starting with http:// or https://";
  }

  // Credits
  if (!creditsRequired) {
    errors.creditsRequired = "Credits required is mandatory.";
  } else {
    const numeric = Number(creditsRequired);
    if (!Number.isFinite(numeric) || numeric < 0) {
      errors.creditsRequired = "Credits required cannot be negative.";
    }
  }

  // Cost
  if (!cost) {
    errors.cost = "Cost is mandatory.";
  } else {
    const numeric = Number(cost);
    if (!Number.isFinite(numeric) || numeric < 0) {
      errors.cost = "Cost cannot be negative.";
    }
  }

  // E3 §14 — only platform scope is supported in this epic
  if (!EVENT_OWNERSHIP_SCOPES.includes(values.ownershipScope as typeof EVENT_OWNERSHIP_SCOPES[number])) {
    errors.ownershipScope = "Invalid ownership scope.";
  }

  if (!["public", "private"].includes(values.visibility)) {
    errors.visibility = "Visibility must be public or private.";
  }

  if (values.promoted && !values.promotionPackageId.trim()) {
    errors.promotionPackageId = "Select a promotion package for promoted Events.";
  }

  if (values.published && values.visibility === "public" && !options?.isSuperAdmin && !values.listingPackageId.trim()) {
    errors.listingPackageId = "Select a listing package to make this event visible in the public catalogue.";
  }
  if (values.published && values.visibility === "private" && values.promoted) {
    errors.form = "Private events cannot be promoted.";
  }

  // Archived/cancelled events cannot be published
  if (values.published) {
    if (values.status === "archived" || values.status === "cancelled") {
      errors.status = "Archived or cancelled Events cannot be published.";
    }
  }

  return errors;
}

// ---------------------------------------------------------------------------
// Factory to merge defaults with overrides
// ---------------------------------------------------------------------------
export function createEventFormValues(
  overrides?: Partial<EventFormValues>,
): EventFormValues {
  return {
    ...DEFAULT_EVENT_FORM_VALUES,
    ...overrides,
  };
}
