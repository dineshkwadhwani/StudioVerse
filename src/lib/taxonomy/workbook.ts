import * as XLSX from "xlsx";

export type TaxonomyTopic = {
  name: string;
  description: string;
};

export type TaxonomySubCategory = {
  name: string;
  description: string;
  topics: TaxonomyTopic[];
};

export type TaxonomyCategory = {
  name: string;
  description: string;
  subCategories: TaxonomySubCategory[];
};

export type TaxonomyCounts = {
  categories: number;
  subCategories: number;
  topics: number;
};

export class TaxonomyWorkbookError extends Error {}

const REQUIRED_COLUMNS = [
  "Category Name",
  "Subcategory Name",
  "Topic Name",
  "Topic Description",
] as const;

function normalizeKey(value: string): string {
  return value.trim().toLocaleLowerCase();
}

export function parseTaxonomyWorkbook(data: Uint8Array): TaxonomyCategory[] {
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(data, { type: "buffer" });
  } catch {
    throw new TaxonomyWorkbookError("The uploaded file could not be read as an Excel workbook.");
  }

  const firstSheetName = workbook.SheetNames[0];
  const sheet = firstSheetName ? workbook.Sheets[firstSheetName] : undefined;
  if (!sheet) {
    throw new TaxonomyWorkbookError("The uploaded workbook has no worksheet.");
  }

  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: "",
    blankrows: false,
  });
  const headers = (rows[0] ?? []).map((value) => String(value).trim().toLocaleLowerCase());
  const columnIndexes = new Map(headers.map((header, index) => [header, index]));
  const missingColumns = REQUIRED_COLUMNS.filter(
    (column) => !columnIndexes.has(column.toLocaleLowerCase()),
  );
  if (missingColumns.length > 0) {
    throw new TaxonomyWorkbookError(
      `The workbook is missing required columns: ${missingColumns.join(", ")}.`,
    );
  }

  const categoryMap = new Map<
    string,
    {
      category: TaxonomyCategory;
      subCategories: Map<string, { subCategory: TaxonomySubCategory; topics: Set<string> }>;
    }
  >();

  for (const [index, row] of rows.slice(1).entries()) {
    const cell = (column: (typeof REQUIRED_COLUMNS)[number]) =>
      String(row[columnIndexes.get(column.toLocaleLowerCase())!] ?? "").trim();

    const categoryName = cell("Category Name");
    const subCategoryName = cell("Subcategory Name");
    const topicName = cell("Topic Name");
    const topicDescription = cell("Topic Description");
    if (![categoryName, subCategoryName, topicName, topicDescription].some(Boolean)) continue;
    if (!categoryName || !subCategoryName || !topicName) {
      throw new TaxonomyWorkbookError(
        `Row ${index + 2} must include a category, subcategory, and topic name.`,
      );
    }

    const categoryKey = normalizeKey(categoryName);
    let categoryEntry = categoryMap.get(categoryKey);
    if (!categoryEntry) {
      categoryEntry = {
        category: { name: categoryName, description: "", subCategories: [] },
        subCategories: new Map(),
      };
      categoryMap.set(categoryKey, categoryEntry);
    }

    const subCategoryKey = normalizeKey(subCategoryName);
    let subCategoryEntry = categoryEntry.subCategories.get(subCategoryKey);
    if (!subCategoryEntry) {
      const subCategory: TaxonomySubCategory = {
        name: subCategoryName,
        description: "",
        topics: [],
      };
      subCategoryEntry = { subCategory, topics: new Set() };
      categoryEntry.subCategories.set(subCategoryKey, subCategoryEntry);
      categoryEntry.category.subCategories.push(subCategory);
    }

    const topicKey = normalizeKey(topicName);
    if (!subCategoryEntry.topics.has(topicKey)) {
      subCategoryEntry.topics.add(topicKey);
      subCategoryEntry.subCategory.topics.push({
        name: topicName,
        description: topicDescription,
      });
    }
  }

  const categories = [...categoryMap.values()].map(({ category }) => category);
  if (categories.length === 0) {
    throw new TaxonomyWorkbookError("The workbook contains no taxonomy rows to import.");
  }
  return categories;
}

export function countTaxonomy(categories: TaxonomyCategory[]): TaxonomyCounts {
  return categories.reduce(
    (counts, category) => ({
      categories: counts.categories + 1,
      subCategories: counts.subCategories + category.subCategories.length,
      topics:
        counts.topics +
        category.subCategories.reduce((total, subCategory) => total + subCategory.topics.length, 0),
    }),
    { categories: 0, subCategories: 0, topics: 0 },
  );
}

export function resourceHasTaxonomyReferences(record: Record<string, unknown>): boolean {
  const hasText = (value: unknown) => typeof value === "string" && value.trim().length > 0;
  return (
    hasText(record.categoryId) ||
    hasText(record.categoryName) ||
    hasText(record.subCategoryId) ||
    hasText(record.subCategoryName) ||
    (Array.isArray(record.topicIds) && record.topicIds.length > 0)
  );
}

export function resourceIsInTenantScope(
  record: Record<string, unknown>,
  tenantId: string,
): boolean {
  return (
    record.tenantId === tenantId ||
    (Array.isArray(record.tenantIds) && record.tenantIds.includes(tenantId))
  );
}
