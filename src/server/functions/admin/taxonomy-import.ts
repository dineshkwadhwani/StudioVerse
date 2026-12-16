import "server-only";
import { randomUUID } from "node:crypto";
import { adminDb } from "@/server/db";
import {
  collection,
  doc,
  query,
  serverTimestamp,
  where,
} from "@/lib/db/firestore";
import {
  countTaxonomy,
  parseTaxonomyWorkbook,
  resourceHasTaxonomyReferences,
  resourceIsInTenantScope,
  type TaxonomyCounts,
  type TaxonomyCategory,
} from "@/lib/taxonomy/workbook";

export type TaxonomyImportMode = "seed" | "reset";

export class TaxonomyImportError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const RESET_BLOCKED_MESSAGE =
  "This taxonomy cannot be reset because a program, tool/assessment, or event is linked to it. Go to the individual category or subcategory to modify or add.";

async function getTenantCategories(tenantId: string) {
  const snapshot = await adminDb.getDocs(
    query(collection({}, "categories"), where("tenantId", "==", tenantId)),
  );
  return snapshot.docs;
}

async function getTenantResources(collectionName: "programs" | "assessments" | "events", tenantId: string) {
  const collectionRef = collection({}, collectionName);
  const [tenantRows, sharedRows] = await Promise.all([
    adminDb.getDocs(query(collectionRef, where("tenantId", "==", tenantId))),
    adminDb.getDocs(query(collectionRef, where("tenantIds", "array-contains", tenantId))),
  ]);
  const uniqueRows = new Map(
    [...tenantRows.docs, ...sharedRows.docs].map((snapshot) => [snapshot.id, snapshot]),
  );
  return [...uniqueRows.values()]
    .map((snapshot) => snapshot.data() as Record<string, unknown>)
    .filter((record) => resourceIsInTenantScope(record, tenantId))
    .filter(resourceHasTaxonomyReferences);
}

async function getLinkedResourceCounts(tenantId: string) {
  const [programs, tools, events] = await Promise.all([
    getTenantResources("programs", tenantId),
    getTenantResources("assessments", tenantId),
    getTenantResources("events", tenantId),
  ]);
  return { programs: programs.length, tools: tools.length, events: events.length };
}

export async function inspectTenantTaxonomyReset(tenantId: string): Promise<{
  canReset: boolean;
  message: string;
}> {
  const existingCategories = await getTenantCategories(tenantId);
  if (existingCategories.length === 0) {
    return { canReset: false, message: "This tenant does not have seeded taxonomy to reset." };
  }

  const linkedResources = await getLinkedResourceCounts(tenantId);
  if (Object.values(linkedResources).some((count) => count > 0)) {
    return { canReset: false, message: RESET_BLOCKED_MESSAGE };
  }

  return { canReset: true, message: "" };
}

function buildCategoryRecords(
  categories: TaxonomyCategory[],
  tenantId: string,
  tenantName: string,
) {
  const now = serverTimestamp();
  return categories.map((category) => ({
    id: randomUUID(),
    name: category.name,
    description: category.description,
    tenantId,
    tenantName,
    subCategories: category.subCategories.map((subCategory) => ({
      id: randomUUID(),
      name: subCategory.name,
      description: subCategory.description,
      topics: subCategory.topics.map((topic) => ({
        id: randomUUID(),
        name: topic.name,
        description: topic.description,
      })),
    })),
    createdAt: now,
    updatedAt: now,
  }));
}

export async function importTenantTaxonomyWorkbook(args: {
  tenantId: string;
  mode: TaxonomyImportMode;
  workbook: Uint8Array;
}): Promise<TaxonomyCounts> {
  const tenantId = args.tenantId.trim();
  if (!tenantId || tenantId === "all") {
    throw new TaxonomyImportError("Select exactly one tenant before importing taxonomy.", 400);
  }

  const tenantSnapshot = await adminDb.getDoc(doc({}, "tenants", tenantId));
  if (!tenantSnapshot.exists()) {
    throw new TaxonomyImportError("The selected tenant was not found.", 404);
  }

  const categories = await getTenantCategories(tenantId);
  if (args.mode === "seed" && categories.length > 0) {
    throw new TaxonomyImportError("This tenant is already seeded. Use Reset to replace its taxonomy.", 409);
  }
  if (args.mode === "reset" && categories.length === 0) {
    throw new TaxonomyImportError("This tenant has no seeded taxonomy to reset. Use Seed instead.", 409);
  }

  if (args.mode === "reset") {
    const linkedResources = await getLinkedResourceCounts(tenantId);
    if (Object.values(linkedResources).some((count) => count > 0)) {
      throw new TaxonomyImportError(RESET_BLOCKED_MESSAGE, 409);
    }
  }

  const parsedCategories = parseTaxonomyWorkbook(args.workbook);
  const counts = countTaxonomy(parsedCategories);
  const tenantData = tenantSnapshot.data() as Record<string, unknown>;
  const tenantName = String(tenantData.tenantName ?? tenantData.name ?? tenantId);
  const categoryRecords = buildCategoryRecords(parsedCategories, tenantId, tenantName);
  const batch = adminDb.writeBatch({});

  for (const existingCategory of categories) {
    batch.delete(existingCategory.ref);
  }
  for (const category of categoryRecords) {
    batch.set(doc({}, "categories", category.id), category);
  }
  await batch.commit();

  return counts;
}
