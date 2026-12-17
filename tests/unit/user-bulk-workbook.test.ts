import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import {
  createManagedUserImportTemplate,
  MANAGED_USER_IMPORT_HEADERS,
  MAX_MANAGED_USER_IMPORT_ROWS,
  ManagedUserWorkbookError,
  parseManagedUserWorkbook,
} from "@/lib/users/user-bulk-workbook";

function workbookBytes(rows: unknown[][], headers: readonly string[] = MANAGED_USER_IMPORT_HEADERS): ArrayBuffer {
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([[...headers], ...rows]);
  XLSX.utils.book_append_sheet(workbook, sheet, "Users");
  return XLSX.write(workbook, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
}

describe("managed user bulk workbook", () => {
  it("creates a downloadable template with separate Users and Example sheets", () => {
    const workbook = XLSX.read(createManagedUserImportTemplate(), { type: "array" });

    expect(workbook.SheetNames).toEqual(["Users", "Example"]);
    expect(XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets.Users, { header: 1 })[0]).toEqual(
      [...MANAGED_USER_IMPORT_HEADERS],
    );
    expect(XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets.Example, { header: 1 })[2]?.[2])
      .toBe("jane.doe@example.com");
  });

  it("normalizes valid rows and skips duplicate email addresses or phone numbers", () => {
    const parsed = parseManagedUserWorkbook(workbookBytes([
      ["Jane", "Doe", "Jane@example.com", "9876543210"],
      ["Duplicate", "Email", "jane@example.com", "9876543211"],
      ["Duplicate", "Phone", "other@example.com", "+919876543210"],
      ["Alex", "Smith", "alex@example.com", "+919876543212"],
    ]));

    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]).toMatchObject({
      rowNumber: 2,
      email: "jane@example.com",
      phoneE164: "+919876543210",
    });
    expect(parsed.errors).toEqual([
      expect.objectContaining({ rowNumber: 3, message: expect.stringContaining("duplicated") }),
      expect.objectContaining({ rowNumber: 4, message: expect.stringContaining("duplicated") }),
    ]);
  });

  it("reports invalid rows and rejects missing headers or oversized workbooks", () => {
    const parsed = parseManagedUserWorkbook(workbookBytes([
      ["", "Doe", "not-an-email", ""],
      ["Valid", "User", "invalid-email", "9876543210"],
    ]));
    expect(parsed.rows).toHaveLength(0);
    expect(parsed.errors[0].message).toContain("required");
    expect(parsed.errors[1].message).toContain("valid email");

    expect(() => parseManagedUserWorkbook(workbookBytes([], ["First Name", "Last Name"])))
      .toThrow(ManagedUserWorkbookError);
    expect(() => parseManagedUserWorkbook(workbookBytes([])))
      .toThrow("Add at least one user");
    expect(() => parseManagedUserWorkbook(workbookBytes(
      Array.from({ length: MAX_MANAGED_USER_IMPORT_ROWS + 1 }, (_, index) => [
        `First${index}`, "Last", `user${index}@example.com`, `98765${String(index).padStart(5, "0")}`,
      ]),
    ))).toThrow(`A maximum of ${MAX_MANAGED_USER_IMPORT_ROWS} users can be uploaded at a time.`);
  });
});
