import { createScopedManagedUserForBulk } from "@/services/manage-users.service";
import {
  createManagedUserImportTemplate,
  parseManagedUserWorkbook,
  type ManagedUserImportIssue,
  type ManagedUserImportRow,
} from "@/lib/users/user-bulk-workbook";

const MAX_WORKBOOK_SIZE = 5 * 1024 * 1024;
const IMPORT_BATCH_SIZE = 5;

export type ManagedUserImportResult = {
  createdCount: number;
  skippedRows: ManagedUserImportIssue[];
};

export async function downloadManagedUserImportTemplate(tenantId: string): Promise<void> {
  if (!tenantId.trim()) throw new Error("A studio must be selected before downloading the template.");

  const workbook = createManagedUserImportTemplate();
  const objectUrl = URL.createObjectURL(new Blob([workbook], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  }));
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = `StudioVerse_User_Template_${tenantId.replace(/[^A-Za-z0-9_-]+/g, "_")}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

async function createRow(args: {
  tenantId: string;
  targetUserType: "professional" | "individual";
  coachProfessionalId?: string;
  row: ManagedUserImportRow;
}): Promise<"created" | "skipped"> {
  return createScopedManagedUserForBulk({
    tenantId: args.tenantId,
    targetUserType: args.targetUserType,
    firstName: args.row.firstName,
    lastName: args.row.lastName,
    email: args.row.email,
    phoneE164: args.row.phoneE164,
    coachProfessionalId: args.coachProfessionalId,
  });
}

export async function uploadManagedUserImportWorkbook(args: {
  tenantId: string;
  targetUserType: "professional" | "individual";
  coachProfessionalId?: string;
  file: File;
}): Promise<ManagedUserImportResult> {
  if (!args.file.name.toLocaleLowerCase().endsWith(".xlsx")) {
    throw new Error("Upload an .xlsx workbook using the provided template.");
  }
  if (args.file.size === 0 || args.file.size > MAX_WORKBOOK_SIZE) {
    throw new Error("The workbook must be non-empty and no larger than 5 MB.");
  }

  const parsed = parseManagedUserWorkbook(await args.file.arrayBuffer());
  const skippedRows = [...parsed.errors];
  let createdCount = 0;

  for (let index = 0; index < parsed.rows.length; index += IMPORT_BATCH_SIZE) {
    const batch = parsed.rows.slice(index, index + IMPORT_BATCH_SIZE);
    const outcomes = await Promise.all(batch.map(async (row) => {
      try {
        return {
          row,
          operation: await createRow({ ...args, row }),
        };
      } catch (error) {
        return {
          row,
          failed: true as const,
          message: error instanceof Error ? error.message : "Could not create this user due to a server error.",
        };
      }
    }));

    for (const outcome of outcomes) {
      if (outcome.failed) {
        skippedRows.push({
          rowNumber: outcome.row.rowNumber,
          name: `${outcome.row.firstName} ${outcome.row.lastName}`,
          message: outcome.message,
        });
      } else if (outcome.operation === "created") {
        createdCount += 1;
      } else {
        skippedRows.push({
          rowNumber: outcome.row.rowNumber,
          name: `${outcome.row.firstName} ${outcome.row.lastName}`,
          message: "An account with this email address or phone number already exists.",
        });
      }
    }
  }

  return { createdCount, skippedRows };
}
