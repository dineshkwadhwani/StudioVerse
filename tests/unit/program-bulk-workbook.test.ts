import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { strFromU8, unzipSync } from "fflate";
import {
  createProgramTemplate,
  parseProgramWorkbook,
  PROGRAM_TEMPLATE_HEADERS,
  type ProgramImportLookups,
} from "@/server/programs/program-bulk-workbook";

const LOOKUPS: ProgramImportLookups = {
  tenantId: "tenant-1",
  tenantName: "Example Studio",
  categories: [{
    id: "category-1",
    name: "Leadership",
    subCategories: [{
      id: "subcategory-1",
      name: "Strategy",
      topics: [
        { id: "topic-1", name: "Vision Setting" },
        { id: "topic-2", name: "Decision Making" },
      ],
    }],
  }],
  languages: [{ name: "English", code: "en" }],
  competencyLevels: [
    { value: 1, label: "Foundation" },
    { value: 2, label: "Developing" },
  ],
};

function validProgramRow(overrides: Record<string, unknown> = {}): unknown[] {
  const values: Record<string, unknown> = {
    "Program Name *": "Leadership Essentials",
    "Short Description": "Build practical leadership skills.",
    "Long Description": "An in-depth program for team leaders.",
    Details: "Participants practice setting direction and making decisions.",
    Visibility: "Public",
    "Category *": "Leadership",
    "Sub Category *": "Strategy",
    "Topics (separate multiple topics with semicolons)": "Vision Setting; Decision Making",
    Language: "English",
    "Competency Level": "Developing (Level 2)",
    "Video URL": "",
    "Credits Required": 5,
    "Available From (YYYY-MM-DD)": "",
    "Expire Date (YYYY-MM-DD)": "",
    "Facilitator Name": "Alex Smith",
    "Delivery Type *": "Course",
    "Duration Value *": 4,
    "Duration Unit *": "Weeks",
    ...overrides,
  };
  return PROGRAM_TEMPLATE_HEADERS.map((header) => values[header]);
}

async function workbookBytes(rows: unknown[][]): Promise<ArrayBuffer> {
  const workbook = XLSX.utils.book_new();
  const worksheet = XLSX.utils.aoa_to_sheet([
    [...PROGRAM_TEMPLATE_HEADERS],
    ...rows,
  ]);
  XLSX.utils.book_append_sheet(workbook, worksheet, "Programs");
  return XLSX.write(workbook, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
}

describe("program bulk workbook", () => {
  it("creates a tenant-specific template with dropdowns and a separate example sheet", () => {
    const bytes = createProgramTemplate(LOOKUPS);
    const workbook = XLSX.read(bytes, { type: "array" });
    const archive = unzipSync(new Uint8Array(bytes));
    const programSheetXml = strFromU8(archive["xl/worksheets/sheet1.xml"]);

    expect(workbook.SheetNames).toEqual(["Programs", "Example", "Lookups"]);
    expect(workbook.Workbook?.Sheets?.find((sheet) => sheet.name === "Lookups")?.Hidden).toBe(2);
    expect(workbook.Workbook?.Names?.map((definedName) => definedName.Name)).toContain("categoriesList");
    expect(XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets.Example, { header: 1 })[1]?.[0]).toBe("Sample Program");
    expect(programSheetXml).toContain('sqref="F2:F101"');
    expect(programSheetXml).toContain("<formula1>categoriesList</formula1>");
    expect(programSheetXml).toContain("<formula1>topicsList</formula1>");
    expect(programSheetXml.indexOf("<autoFilter")).toBeLessThan(programSheetXml.indexOf("<dataValidations"));
    expect(programSheetXml.indexOf("<dataValidations")).toBeLessThan(programSheetXml.indexOf("<ignoredErrors"));
    expect(workbook.Sheets.Programs["!ref"]).toBe("A1:R101");
    expect(JSON.stringify(workbook.Sheets.Programs)).not.toContain("Thumbnail");
  });

  it("maps tenant taxonomy, language and semicolon-separated topics into a draft", async () => {
    const parsed = await parseProgramWorkbook(await workbookBytes([validProgramRow()]), LOOKUPS);

    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].input).toMatchObject({
      tenantId: "tenant-1",
      tenantIds: ["tenant-1"],
      categoryId: "category-1",
      subCategoryId: "subcategory-1",
      topicIds: ["topic-1", "topic-2"],
      language: "en",
      competencyLevel: 2,
      status: "draft",
      publicationState: "draft",
      promoted: false,
      promotionStatus: "none",
      listingStatus: "none",
      thumbnailUrl: null,
      thumbnailPath: null,
    });
  });

  it("keeps valid rows and reports invalid tenant taxonomy values by row", async () => {
    const parsed = await parseProgramWorkbook(
      await workbookBytes([
        validProgramRow(),
        validProgramRow({
          "Program Name *": "Invalid Program",
          "Sub Category *": "Unrelated Category",
        }),
      ]),
      LOOKUPS,
    );

    expect(parsed.rows).toHaveLength(1);
    expect(parsed.errors).toEqual([
      expect.objectContaining({
        rowNumber: 3,
        name: "Invalid Program",
        message: "Choose a Sub Category that belongs to the selected Category.",
      }),
    ]);
  });

  it("rejects workbooks larger than the per-upload row limit", async () => {
    const bytes = await workbookBytes(
      Array.from({ length: 101 }, () => validProgramRow()),
    );

    expect(() => parseProgramWorkbook(bytes, LOOKUPS)).toThrow(
      "A maximum of 100 program rows can be uploaded at a time.",
    );
  });
});
