import { listIndividualsForCohortScope, saveCohort } from "@/services/cohorts.service";
import {
  parseCohortImportWorkbook,
  type CohortImportIssue,
} from "@/lib/cohorts/cohort-import-workbook";
import {
  MIN_COHORT_MEMBER_COUNT,
  type SaveCohortInput,
} from "@/types/cohort";

export type CohortBulkImportInput = Omit<
  SaveCohortInput, "cohortId" | "existingIndividualIds" | "newIndividuals"
>;

export type CohortBulkImportResult = {
  addedCount: number;
  notAdded: CohortImportIssue[];
  missingEmails: string[];
  cohortCreated: boolean;
  message: string;
};

export async function importCohortMembers(
  input: CohortBulkImportInput,
  file: File,
): Promise<CohortBulkImportResult> {
  if (!input.name.trim()) throw new Error("Cohort name is required.");
  if (!file.name.toLowerCase().endsWith(".xlsx") || !file.size || file.size > 5 * 1024 * 1024) {
    throw new Error("Choose a non-empty .xlsx workbook no larger than 5 MB.");
  }
  const parsed = parseCohortImportWorkbook(await file.arrayBuffer());
  const users = await listIndividualsForCohortScope({
    role: input.creatorRole,
    tenantId: input.tenantId,
    companyId: input.creatorRole === "company" ? input.creatorUserId : input.creatorCompanyId,
    professionalId: input.creatorRole === "professional" ? input.creatorUserId : undefined,
  });
  const eligible = users.filter((user) =>
    !user.isPending && user.tenantId === input.tenantId &&
    user.userType === "individual" && user.status === "active",
  );
  const byEmail = new Map(eligible.map((user) => [user.email.trim().toLowerCase(), user]));
  const notAdded = [...parsed.notAdded];
  const matched: { id: string; rowNumber: number; email: string }[] = [];
  const missingEmails: string[] = [];
  const assignedProfessionalId = input.creatorRole === "professional"
    ? input.creatorUserId : input.professionalId;
  for (const row of parsed.rows) {
    const user = byEmail.get(row.email);
    if (!user) {
      missingEmails.push(row.email);
      notAdded.push({ ...row, reason: "User does not exist as an active member in your company scope. Please create the user first." });
    } else if (assignedProfessionalId && user.associatedProfessionalId &&
        user.associatedProfessionalId !== assignedProfessionalId) {
      notAdded.push({ ...row, reason: "User is already assigned to a different professional." });
    } else {
      matched.push({ ...row, id: user.id });
    }
  }
  if (matched.length < MIN_COHORT_MEMBER_COUNT) {
    const message = `No cohort was created. At least ${MIN_COHORT_MEMBER_COUNT} eligible users are required.`;
    notAdded.push(...matched.map((row) => ({ ...row, reason: message })));
    return { addedCount: 0, notAdded, missingEmails, cohortCreated: false, message };
  }
  await saveCohort({
    ...input,
    existingIndividualIds: matched.map((user) => user.id),
    newIndividuals: [],
  });
  return {
    addedCount: matched.length,
    notAdded,
    missingEmails,
    cohortCreated: true,
    message: "Cohort created successfully.",
  };
}

export function downloadCohortWorkbook(data: ArrayBuffer, filename: string): void {
  const url = URL.createObjectURL(new Blob([data], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
