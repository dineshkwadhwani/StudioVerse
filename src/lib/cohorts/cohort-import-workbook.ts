import * as XLSX from "xlsx";

export const MAX_COHORT_IMPORT_ROWS = 1000;

export type CohortImportIssue = {
  rowNumber: number;
  email: string;
  reason: string;
};

export function createCohortImportTemplate(): ArrayBuffer {
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([["Email Address"]]);
  sheet["!cols"] = [{ wch: 42 }];
  XLSX.utils.book_append_sheet(workbook, sheet, "Members");
  return XLSX.write(workbook, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
}

export function parseCohortImportWorkbook(data: ArrayBuffer): {
  rows: { rowNumber: number; email: string }[];
  notAdded: CohortImportIssue[];
} {
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(data, { type: "array", sheetRows: MAX_COHORT_IMPORT_ROWS + 2 });
  } catch {
    throw new Error("The workbook could not be read. Use the provided Excel template.");
  }
  const sheet = workbook.Sheets.Members;
  if (!sheet) throw new Error('Use the "Members" sheet in the provided template.');
  const cells = XLSX.utils.sheet_to_json<string[]>(sheet, {
    header: 1, raw: false, defval: "", blankrows: true,
  });
  if (cells[0]?.[0]?.trim().toLowerCase() !== "email address") {
    throw new Error('The first column must be "Email Address". Download a fresh template.');
  }
  const entries = cells.slice(1).flatMap((row, index) => {
    const email = (row[0] ?? "").trim().toLowerCase();
    return email ? [{ rowNumber: index + 2, email }] : [];
  });
  if (sheet["!fullref"] || entries.length > MAX_COHORT_IMPORT_ROWS) {
    throw new Error(`Upload no more than ${MAX_COHORT_IMPORT_ROWS} email addresses at a time.`);
  }
  if (!entries.length) throw new Error("Add at least one email address before uploading.");
  const rows: typeof entries = [];
  const notAdded: CohortImportIssue[] = [];
  const seen = new Set<string>();
  for (const row of entries) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) {
      notAdded.push({ ...row, reason: "Invalid email address." });
    } else if (seen.has(row.email)) {
      notAdded.push({ ...row, reason: "Duplicate email address in the workbook." });
    } else {
      seen.add(row.email);
      rows.push(row);
    }
  }
  return { rows, notAdded };
}

export function createCohortNotAddedWorkbook(rows: CohortImportIssue[]): ArrayBuffer {
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    ["Email Address", "Reason"],
    ...rows.map((row) => [row.email, row.reason]),
  ]);
  sheet["!cols"] = [{ wch: 42 }, { wch: 80 }];
  XLSX.utils.book_append_sheet(workbook, sheet, "Not Added");
  return XLSX.write(workbook, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
}
