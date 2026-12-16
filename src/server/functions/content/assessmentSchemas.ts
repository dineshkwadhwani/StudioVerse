import { z } from "zod";

export const ASSESSMENT_STATUSES = ["draft", "published", "archived"] as const;
export const ASSESSMENT_PUBLICATION_STATES = ["unpublished", "published", "scheduled", "pending_publication_review", "rejected_publication"] as const;
export const ASSESSMENT_VISIBILITIES = ["public", "private"] as const;
export const ASSESSMENT_OWNERSHIP_SCOPES = ["platform", "tenant", "professional"] as const;
export const ASSESSMENT_PROMOTION_STATUSES = ["none", "requested", "promoted"] as const;
export const ASSESSMENT_LISTING_STATUSES = ["none", "requested", "approved", "rejected"] as const;

const optionalNullableString = z.string().trim().nullable().optional().transform((value) => {
  const normalized = value?.trim() ?? "";
  return normalized ? normalized : null;
});

const optionSchema = z.object({
  label: z.string().trim().min(1),
  value: z.string().trim().min(1),
});

const questionSchema = z.object({
  questionText: z.string().trim().min(1),
  options: z.array(optionSchema).default([]),
  correctAnswers: z.array(z.string().trim().min(1)).default([]),
  scoringRule: z.string().trim().default("correct=1, wrong=0"),
  imageDescription: z.string().trim().optional(),
  tags: z.array(z.string().trim()).optional(),
  weight: z.number().finite().positive().optional(),
});

export const assessmentWriteSchema = z.object({
  id: z.string().trim().optional(),
  tenantId: z.string().trim().min(1, "tenantId is required."),
  tenantIds: z.array(z.string().trim().min(1)).optional().default([]),
  competencyLevel: z.number().int().min(1).max(5).optional().default(1),
  name: z.string().trim().min(1, "name is required."),
  categoryId: optionalNullableString,
  categoryName: optionalNullableString,
  subCategoryId: optionalNullableString,
  subCategoryName: optionalNullableString,
  topicIds: z.array(z.string().trim()).optional().default([]),
  shortDescription: z.string().trim().default(""),
  longDescription: z.string().trim().default(""),
  assessmentImageUrl: z.string().trim().default(""),
  assessmentImagePath: z.string().trim().default(""),
  assessmentContext: z.string().trim().default(""),
  assessmentBenefit: z.string().trim().default(""),
  assessmentType: z.string().trim().min(1),
  renderStyle: z.string().trim().min(1),
  reportStyle: z.string().trim().min(1),
  creditsRequired: z.number().finite().nonnegative(),
  questionBankCount: z.number().int().nonnegative(),
  questionsPerAttempt: z.number().int().positive(),
  analysisPrompt: z.string().trim().default(""),
  questionGenerationPrompt: z.string().trim().default(""),
  status: z.enum(ASSESSMENT_STATUSES),
  promoted: z.boolean().default(false),
  promotionPackageId: optionalNullableString,
  promotionStatus: z.enum(ASSESSMENT_PROMOTION_STATUSES).default("none"),
  listingPackageId: optionalNullableString,
  listingStatus: z.enum(ASSESSMENT_LISTING_STATUSES).default("none"),
  publicationState: z.enum(ASSESSMENT_PUBLICATION_STATES),
  visibility: z.enum(ASSESSMENT_VISIBILITIES),
  ownershipScope: z.enum(ASSESSMENT_OWNERSHIP_SCOPES),
  ownerEntityId: z.string().trim().default(""),
  generatedQuestions: z.array(questionSchema).default([]),
  existingQuestionCount: z.number().int().nonnegative().optional().default(0),
});

export type AssessmentWriteInput = z.infer<typeof assessmentWriteSchema>;

export function validateAssessmentBusinessRules(input: AssessmentWriteInput): string[] {
  const issues: string[] = [];
  const tenantIds = input.tenantIds.length > 0 ? input.tenantIds : [input.tenantId];
  const isPublishing = input.status === "published" || input.publicationState === "published" ||
    input.publicationState === "pending_publication_review";

  if (tenantIds.length === 0) {
    issues.push("At least one tenant is required.");
  }

  if (input.generatedQuestions.length === 0 && input.id == null) {
    issues.push("At least one question is required.");
  }

  if (input.promoted && !input.promotionPackageId) {
    issues.push("promotionPackageId is required when promotion is requested.");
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
      issues.push("Assessment name is required to publish.");
    }
    if (input.generatedQuestions.length === 0 && input.questionBankCount <= 0) {
      issues.push("At least one question is required to publish.");
    }
  }

  return issues;
}

export function toFirestoreAssessmentData(input: AssessmentWriteInput): Record<string, unknown> {
  const tenantIds = input.tenantIds.length > 0 ? input.tenantIds : [input.tenantId];
  const isPublished = input.status === "published" || input.publicationState === "published";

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
    assessmentImageUrl: input.assessmentImageUrl.trim(),
    assessmentImagePath: input.assessmentImagePath.trim(),
    assessmentContext: input.assessmentContext.trim(),
    assessmentBenefit: input.assessmentBenefit.trim(),
    assessmentType: input.assessmentType,
    renderStyle: input.renderStyle,
    reportStyle: input.reportStyle,
    creditsRequired: input.creditsRequired,
    questionBankCount: input.questionBankCount,
    questionsPerAttempt: input.questionsPerAttempt,
    analysisPrompt: input.analysisPrompt.trim(),
    questionGenerationPrompt: input.questionGenerationPrompt.trim(),
    status: input.status,
    promoted: input.promotionStatus === "promoted",
    promotionPackageId: input.promotionStatus === "none" ? null : input.promotionPackageId,
    promotionStatus: input.promotionStatus,
    listingPackageId: input.listingStatus === "none" ? null : input.listingPackageId,
    listingStatus: input.listingStatus,
    publicationState: input.publicationState,
    visibility: input.visibility,
    ownershipScope: input.ownershipScope,
    ownerEntityId: input.ownerEntityId.trim(),
    publishedAt: isPublished ? new Date() : null,
  };
}
