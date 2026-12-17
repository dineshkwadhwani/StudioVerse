import * as XLSX from "xlsx";
import { normalizePhoneE164 } from "@/lib/phone";

export const MAX_MANAGED_USER_IMPORT_ROWS = 100;

export const MANAGED_USER_IMPORT_HEADERS = [
  "First Name *",
  "Last Name *",
  "Email Address *",
  "Phone Number *",
] as const;

export type ManagedUserImportRow = {
  rowNumber: number;
  firstName: string;
  lastName: string;
  email: string;
  phoneE164: string;
};

export type ManagedUserImportIssue = {
  rowNumber: number;
  name?: string;
  message: string;
};

export type ParsedManagedUserWorkbook = {
  rows: ManagedUserImportRow[];
  errors: ManagedUserImportIssue[];
};

export class ManagedUserWorkbookError extends Error {}

function cellText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value).trim();
  return "";
}

function normalizedHeader(value: unknown): string {
  return cellText(value).toLocaleLowerCase().replace(/\s+\*$/, "");
}

function rowName(firstName: string, lastName: string): string | undefined {
  return `${firstName} ${lastName}`.trim() || undefined;
}

export function createManagedUserImportTemplate(): ArrayBuffer {
  const workbook = XLSX.utils.book_new();
  const users = XLSX.utils.aoa_to_sheet([[...MANAGED_USER_IMPORT_HEADERS], []]);
  users["!cols"] = [{ wch: 22 }, { wch: 22 }, { wch: 32 }, { wch: 22 }];
  XLSX.utils.book_append_sheet(workbook, users, "Users");

  const example = XLSX.utils.aoa_to_sheet([
    ["Example only - do not upload this sheet"],
    [...MANAGED_USER_IMPORT_HEADERS],
    ["Jane", "Doe", "jane.doe@example.com", "+919876543210"],
  ]);
  XLSX.utils.book_append_sheet(workbook, example, "Example");

  return XLSX.write(workbook, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
}

export function parseManagedUserWorkbook(data: ArrayBuffer): ParsedManagedUserWorkbook {
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(data, { type: "array", raw: false });
  } catch {
    throw new ManagedUserWorkbookError("The workbook could not be read. Download a fresh template and try again.");
  }

  const sheet = workbook.Sheets.Users;
  if (!sheet) {
    throw new ManagedUserWorkbookError('The workbook must contain a "Users" sheet from the provided template.');
  }

  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: "",
    raw: false,
    blankrows: true,
  });
  const headers = rows[0] ?? [];
  const headerIndexes = MANAGED_USER_IMPORT_HEADERS.map((header) =>
    headers.findIndex((value) => normalizedHeader(value) === normalizedHeader(header)),
  );
  if (headerIndexes.some((index) => index < 0) || new Set(headerIndexes).size !== headerIndexes.length) {
    throw new ManagedUserWorkbookError("The Users sheet is missing required template columns. Download a fresh template.");
  }

  const dataRows = rows.slice(1).flatMap((cells, index) => {
    const [firstNameIndex, lastNameIndex, emailIndex, phoneIndex] = headerIndexes;
    const firstName = cellText(cells[firstNameIndex]);
    const lastName = cellText(cells[lastNameIndex]);
    const email = cellText(cells[emailIndex]).toLocaleLowerCase();
    const phoneE164 = normalizePhoneE164(cellText(cells[phoneIndex]));
    if (!firstName && !lastName && !email && !phoneE164) return [];
    return [{
      rowNumber: index + 2,
      firstName,
      lastName,
      email,
      phoneE164,
    }];
  });

  if (dataRows.length === 0) {
    throw new ManagedUserWorkbookError("Add at least one user to the Users sheet before uploading.");
  }

  if (dataRows.length > MAX_MANAGED_USER_IMPORT_ROWS) {
    throw new ManagedUserWorkbookError(
      `A maximum of ${MAX_MANAGED_USER_IMPORT_ROWS} users can be uploaded at a time.`,
    );
  }

  const parsed: ParsedManagedUserWorkbook = { rows: [], errors: [] };
  const seenEmails = new Set<string>();
  const seenPhones = new Set<string>();

  for (const row of dataRows) {
    const name = rowName(row.firstName, row.lastName);
    if (!row.firstName || !row.lastName || !row.email || !row.phoneE164) {
      parsed.errors.push({
        rowNumber: row.rowNumber,
        name,
        message: "First name, last name, email, and phone number are required.",
      });
      continue;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) {
      parsed.errors.push({ rowNumber: row.rowNumber, name, message: "Enter a valid email address." });
      continue;
    }
    const isDuplicate = seenEmails.has(row.email) || seenPhones.has(row.phoneE164);
    seenEmails.add(row.email);
    seenPhones.add(row.phoneE164);
    if (isDuplicate) {
      parsed.errors.push({
        rowNumber: row.rowNumber,
        name,
        message: "This email address or phone number is duplicated in the workbook.",
      });
      continue;
    }

    parsed.rows.push(row);
  }

  return parsed;
}
