import {httpsCallable} from "@/lib/db/functions";
import {getDownloadURL, ref, uploadBytes} from "@/lib/db/storage";
import {functions, storage} from "@/services/firebase";
import type {AssessmentRecord, GeneratedQuestion} from "@/types/assessment";

export type AssessmentQuestionWriteInput = GeneratedQuestion;

export type AssessmentWriteInput = {
  id?: string;
  tenantId: string;
  tenantIds: string[];
  competencyLevel: number;
  name: string;
  categoryId: string | null;
  categoryName: string | null;
  subCategoryId: string | null;
  subCategoryName: string | null;
  language: string;
  shortDescription: string;
  longDescription: string;
  assessmentImageUrl: string;
  assessmentImagePath: string;
  assessmentContext: string;
  assessmentBenefit: string;
  assessmentType: string;
  renderStyle: string;
  reportStyle: string;
  creditsRequired: number;
  questionBankCount: number;
  questionsPerAttempt: number;
  analysisPrompt: string;
  questionGenerationPrompt: string;
  status: "draft" | "published" | "archived";
  promoted: boolean;
  promotionPackageId: string | null;
  promotionStatus: "none" | "requested" | "promoted";
  listingPackageId: string | null;
  listingStatus: "none" | "requested" | "approved" | "rejected";
  publicationState: "unpublished" | "published" | "scheduled" | "pending_publication_review" | "rejected_publication";
  visibility: "public" | "private";
  ownershipScope: "platform" | "tenant" | "professional";
  ownerEntityId: string;
  generatedQuestions: AssessmentQuestionWriteInput[];
  existingQuestionCount?: number;
  topicIds?: string[];
};

export function planAssessmentPlacement(input: {
  existing?: Pick<AssessmentRecord, "promotionStatus" | "promotionPackageId" | "listingStatus" | "listingPackageId">;
  isSuperAdmin: boolean;
  publish: boolean;
  promoted: boolean;
  promotionPackageId: string;
  listingPackageId: string;
}) {
  const { existing, isSuperAdmin, publish, promoted, promotionPackageId, listingPackageId } = input;
  const existingPromotion = existing?.promotionStatus === "requested" || existing?.promotionStatus === "promoted";
  const existingListing = existing?.listingStatus === "requested" || existing?.listingStatus === "approved";

  if (existingPromotion && (!promoted || promotionPackageId !== (existing.promotionPackageId ?? ""))) {
    throw new Error("Existing promotion requests and packages cannot be changed here.");
  }
  if (existingListing && (!publish || listingPackageId !== (existing.listingPackageId ?? ""))) {
    throw new Error("Existing listing requests and packages cannot be changed here.");
  }

  const promotionStatus = existingPromotion ? existing.promotionStatus :
    promoted && promotionPackageId ? (isSuperAdmin ? "promoted" : "requested") : "none";
  const listingStatus = existingListing ? existing.listingStatus :
    publish && listingPackageId ? (isSuperAdmin ? "approved" : "requested") : "none";

  return {
    promotionStatus,
    listingStatus,
    approvePromotion: isSuperAdmin && !existingPromotion && promotionStatus === "promoted",
    approveListing: isSuperAdmin && !existingListing && listingStatus === "approved",
  } as const;
}

export async function uploadAssessmentImage(args: {
  tenantId: string;
  assessmentId: string;
  file: File;
}): Promise<{assessmentImageUrl: string; assessmentImagePath: string}> {
  const extension = args.file.name.split(".").pop()?.toLowerCase();
  const safeExtension = extension === "jpg" || extension === "jpeg" || extension === "png" || extension === "webp"
    ? extension : "jpg";
  const assessmentImagePath = `assessments/${args.tenantId}/${args.assessmentId}/cover-${crypto.randomUUID()}.${safeExtension}`;
  const storageRef = ref(storage, assessmentImagePath);
  await uploadBytes(storageRef, args.file, {contentType: args.file.type});
  const assessmentImageUrl = await getDownloadURL(storageRef);
  return {assessmentImageUrl, assessmentImagePath};
}

const createAssessmentCallable = httpsCallable<Record<string, unknown>, {id: string; status: string}>(
  functions,
  "createAssessment",
);
const updateAssessmentCallable = httpsCallable<Record<string, unknown>, {id: string; status: string}>(
  functions,
  "updateAssessment",
);

function sanitizePayload(input: AssessmentWriteInput): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    ...input,
    competencyLevel: input.competencyLevel,
    language: input.language,
    promotionPackageId: input.promotionPackageId,
  };

  if (!payload.id) {
    delete payload.id;
  }

  return payload;
}

export async function createAssessment(input: AssessmentWriteInput): Promise<{id: string}> {
  const result = await createAssessmentCallable(sanitizePayload(input));
  return {id: result.data.id};
}

export async function updateAssessment(input: AssessmentWriteInput): Promise<{id: string}> {
  if (!input.id) {
    throw new Error("updateAssessment requires an assessment id.");
  }

  const result = await updateAssessmentCallable(sanitizePayload(input));
  return {id: result.data.id};
}

export async function saveAssessmentDefinition(input: AssessmentWriteInput, isExisting: boolean): Promise<{id: string}> {
  return isExisting ? updateAssessment(input) : createAssessment(input);
}
