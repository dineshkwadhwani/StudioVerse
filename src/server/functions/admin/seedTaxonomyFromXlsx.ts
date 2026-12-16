import "server-only";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { readFileSync } from "node:fs";
import * as xlsx from "xlsx";
import { adminDb } from "@/server/db";
import { collection, doc, limit, query, serverTimestamp, where } from "@/lib/db/firestore";
import { FnError, requireSuperadmin, str, type FnHandler } from "@/server/functions/types";

type TaxonomyRow = Record<string, unknown>;

const FALLBACK_ROWS: TaxonomyRow[] = [
  { "Category Name": "Leadership", "Subcategory Name": "Strategic", "Topic Name": "Vision Setting", "Topic Description": "Setting organizational vision" },
  { "Category Name": "Leadership", "Subcategory Name": "Strategic", "Topic Name": "Change Management", "Topic Description": "Managing organizational change" },
  { "Category Name": "Leadership", "Subcategory Name": "Communication", "Topic Name": "Public Speaking", "Topic Description": "Effective public speaking skills" },
  { "Category Name": "Technical", "Subcategory Name": "Programming", "Topic Name": "JavaScript", "Topic Description": "JavaScript fundamentals" },
  { "Category Name": "Technical", "Subcategory Name": "Programming", "Topic Name": "TypeScript", "Topic Description": "TypeScript advanced patterns" },
];

function readTaxonomyRows(): TaxonomyRow[] {
  try {
    const file = path.join(process.cwd(), "src", "server", "seed-data", "StudioVerse_CoachingStudio_Master_Taxonomy.xlsx");
    const workbook = xlsx.read(readFileSync(file), { type: "buffer" });
    return xlsx.utils.sheet_to_json<TaxonomyRow>(workbook.Sheets[workbook.SheetNames[0]]);
  } catch (error) {
    console.error("seedTaxonomyFromXlsx: failed to read Excel file, using fallback rows", error);
    return FALLBACK_ROWS;
  }
}

const cell = (row: TaxonomyRow, key: string): string => String(row[key] ?? "").trim();

export const seedTaxonomyFromXlsx: FnHandler = async (data, caller) => {
  requireSuperadmin(caller);

  const tenantId = str(data.tenantId);
  if (!tenantId) throw new FnError("invalid-argument", "tenantId is required");

  const rows = readTaxonomyRows();
  if (rows.length === 0) {
    throw new FnError("invalid-argument", "No rows found to seed. Excel file may be empty.");
  }

  const existing = await adminDb.getDocs(query(collection({}, "categories"), where("tenantId", "==", tenantId), limit(1)));
  if (!existing.empty) {
    return {
      status: "already-exists",
      categories: 0,
      subCategories: 0,
      topics: 0,
      message: "Seed data already exists. Aborting new seed operation.",
    };
  }

  type Topic = { id: string; name: string; description: string };
  type SubCategory = { id: string; name: string; description: string; topics: Topic[] };
  type Category = { id: string; name: string; subCategories: Map<string, SubCategory> };

  const categories = new Map<string, Category>();
  const topicKeys = new Set<string>();
  let subCategoryCount = 0;

  for (const row of rows) {
    const categoryName = cell(row, "Category Name");
    const subCategoryName = cell(row, "Subcategory Name");
    const topicName = cell(row, "Topic Name");
    const description = cell(row, "Topic Description");
    if (!categoryName || !subCategoryName || !topicName) continue;

    let category = categories.get(categoryName);
    if (!category) {
      category = { id: randomUUID(), name: categoryName, subCategories: new Map() };
      categories.set(categoryName, category);
    }
    let subCategory = category.subCategories.get(subCategoryName);
    if (!subCategory) {
      subCategory = { id: randomUUID(), name: subCategoryName, description: "", topics: [] };
      category.subCategories.set(subCategoryName, subCategory);
      subCategoryCount += 1;
    }
    const topicKey = `${categoryName}::${subCategoryName}::${topicName.toLowerCase()}`;
    if (!topicKeys.has(topicKey)) {
      topicKeys.add(topicKey);
      subCategory.topics.push({ id: randomUUID(), name: topicName, description });
    }
  }

  for (const category of categories.values()) {
    await adminDb.setDoc(
      doc({}, "categories", category.id),
      {
        id: category.id,
        name: category.name,
        description: "",
        tenantId,
        tenantName: tenantId,
        subCategories: [...category.subCategories.values()],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  }

  return {
    status: "seeded",
    categories: categories.size,
    subCategories: subCategoryCount,
    topics: topicKeys.size,
    message: "Taxonomy seeded successfully.",
  };
};
