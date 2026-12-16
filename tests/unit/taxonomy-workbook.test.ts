import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import {
  countTaxonomy,
  parseTaxonomyWorkbook,
  resourceHasTaxonomyReferences,
  resourceIsInTenantScope,
  TaxonomyWorkbookError,
} from "@/lib/taxonomy/workbook";

function makeWorkbook(rows: unknown[][]): Uint8Array {
  const worksheet = XLSX.utils.aoa_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Taxonomy");
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
}

describe("taxonomy workbook parsing", () => {
  it("groups rows into a taxonomy hierarchy and removes duplicate topics", () => {
    const categories = parseTaxonomyWorkbook(
      makeWorkbook([
        ["Category Name", "Subcategory Name", "Topic Name", "Topic Description"],
        ["Leadership", "Strategic", "Vision Setting", "Set direction"],
        ["Leadership", "Strategic", "vision setting", "Duplicate"],
        ["Leadership", "Communication", "Public Speaking", "Present clearly"],
      ]),
    );

    expect(countTaxonomy(categories)).toEqual({
      categories: 1,
      subCategories: 2,
      topics: 2,
    });
    expect(categories[0].subCategories[0].topics[0]).toEqual({
      name: "Vision Setting",
      description: "Set direction",
    });
  });

  it("rejects workbooks missing the current template columns", () => {
    expect(() =>
      parseTaxonomyWorkbook(
        makeWorkbook([
          ["Category Name", "Subcategory Name", "Topic Name"],
          ["Leadership", "Strategic", "Vision Setting"],
        ]),
      ),
    ).toThrow(TaxonomyWorkbookError);
  });

  it("rejects partially completed taxonomy rows", () => {
    expect(() =>
      parseTaxonomyWorkbook(
        makeWorkbook([
          ["Category Name", "Subcategory Name", "Topic Name", "Topic Description"],
          ["Leadership", "", "Vision Setting", ""],
        ]),
      ),
    ).toThrow(/Row 2 must include/);
  });
});

describe("resource taxonomy references", () => {
  it("detects category, subcategory, or topic references", () => {
    expect(resourceHasTaxonomyReferences({ categoryId: "category-1" })).toBe(true);
    expect(resourceHasTaxonomyReferences({ subCategoryName: "Strategic" })).toBe(true);
    expect(resourceHasTaxonomyReferences({ topicIds: ["topic-1"] })).toBe(true);
    expect(resourceHasTaxonomyReferences({ name: "Unclassified resource" })).toBe(false);
  });

  it("limits resource references to the selected tenant", () => {
    expect(resourceIsInTenantScope({ tenantId: "coaching-studio" }, "training-studio")).toBe(false);
    expect(
      resourceIsInTenantScope(
        { tenantId: "coaching-studio", tenantIds: ["coaching-studio", "training-studio"] },
        "training-studio",
      ),
    ).toBe(true);
  });
});
