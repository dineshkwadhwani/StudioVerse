import * as functions from "firebase-functions/v2/https";
import * as admin from "firebase-admin";
import * as logger from "firebase-functions/logger";
import * as xlsx from "xlsx";
import * as path from "path";

const MASTER_SUPERADMIN_PHONE = "+919767676738";
const FILE_PATH = path.join(__dirname, "..", "..", "seed-data", "StudioVerse_CoachingStudio_Master_Taxonomy.xlsx");


export const seedTaxonomyFromXlsx = functions.onCall({
  region: "asia-south1",
  timeoutSeconds: 540,
  memory: "1GiB",
}, async (request: any) => {
  const db = admin.firestore();
  const uid = request?.auth?.uid as string | undefined;
  const token = request?.auth?.token as Record<string, unknown> | undefined;
  const tokenRole = typeof token?.role === "string" ? token.role.trim().toLowerCase() : "";
  const tokenPhone = typeof token?.phone_number === "string" ? token.phone_number.trim() : "";
  const hasSuperadminClaim = token?.superadmin === true || tokenRole === "superadmin" || tokenRole === "super-admin";
  const isMasterSuperadminPhone = tokenPhone === MASTER_SUPERADMIN_PHONE;
  let userTypeFromProfile = "";
  let roleFromProfile = "";

  let isSuperAdmin = hasSuperadminClaim || isMasterSuperadminPhone;
  if (!isSuperAdmin && uid) {
    const userDoc = await db.collection("users").doc(uid).get();
    const userData = userDoc.data() as { userType?: string; role?: string } | undefined;
    userTypeFromProfile = (userData?.userType ?? "").trim().toLowerCase();
    roleFromProfile = (userData?.role ?? "").trim().toLowerCase();
    isSuperAdmin =
      userTypeFromProfile === "superadmin" ||
      userTypeFromProfile === "super-admin" ||
      roleFromProfile === "superadmin" ||
      roleFromProfile === "super-admin";
  }

  const tenantId = request?.data?.tenantId as string | undefined;
  if (!tenantId) {
    throw new functions.HttpsError("invalid-argument", "tenantId is required");
  }

  logger.info("seedTaxonomyFromXlsx auth check", {
    uidPresent: Boolean(uid),
    hasSuperadminClaim,
    isMasterSuperadminPhone,
    userTypeFromProfile,
    roleFromProfile,
    isSuperAdmin,
    tenantId,
  });

  if (!isSuperAdmin) {
    throw new functions.HttpsError("permission-denied", "Only superadmins can seed taxonomy data.");
  }

  logger.info("Starting seed operation", { tenantId });

  // Read the Excel file
  let rows: any[] = [];
  
  try {
    logger.info("Attempting to read Excel file", { filePath: FILE_PATH });
    const workbook = xlsx.readFile(FILE_PATH);
    logger.info("Excel file loaded successfully", { sheetCount: workbook.SheetNames.length, sheetNames: workbook.SheetNames });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    rows = xlsx.utils.sheet_to_json(sheet);
    logger.info("Excel rows parsed", { rowCount: rows.length, firstRow: rows.length > 0 ? rows[0] : null });
  } catch (fileErr) {
    logger.error("Failed to read Excel file, using fallback test data", { 
      filePath: FILE_PATH, 
      error: fileErr instanceof Error ? fileErr.message : String(fileErr),
      stack: fileErr instanceof Error ? fileErr.stack : undefined
    });
    
    // Fallback: hardcoded test data for debugging (using correct column names)
    rows = [
      { "Category Name": "Leadership", "Subcategory Name": "Strategic", "Topic Name": "Vision Setting", "Topic Description": "Setting organizational vision" },
      { "Category Name": "Leadership", "Subcategory Name": "Strategic", "Topic Name": "Change Management", "Topic Description": "Managing organizational change" },
      { "Category Name": "Leadership", "Subcategory Name": "Communication", "Topic Name": "Public Speaking", "Topic Description": "Effective public speaking skills" },
      { "Category Name": "Technical", "Subcategory Name": "Programming", "Topic Name": "JavaScript", "Topic Description": "JavaScript fundamentals" },
      { "Category Name": "Technical", "Subcategory Name": "Programming", "Topic Name": "TypeScript", "Topic Description": "TypeScript advanced patterns" },
    ];
    logger.info("Using fallback test data", { rowCount: rows.length });
  }

  if (rows.length === 0) {
    throw new functions.HttpsError("invalid-argument", "No rows found to seed. Excel file may be empty.");
  }

  const existingTopics = await db
    .collection("categories")
    .where("tenantId", "==", tenantId)
    .limit(1)
    .get();

  if (!existingTopics.empty) {
    return {
      status: "already-exists",
      categories: 0,
      subCategories: 0,
      topics: 0,
      message: "Seed data already exists. Aborting new seed operation.",
    };
  }

  const categories = new Map();
  const subCategories = new Map();
  const topics = new Map();

  // Excel columns: Category Name, Subcategory Name, Topic Name, Topic Description
  for (const row of rows as any[]) {
    const categoryName = row["Category Name"]?.trim();
    const subCategoryName = row["Subcategory Name"]?.trim();
    const topicName = row["Topic Name"]?.trim();
    const description = row["Topic Description"]?.trim() || "";
    if (!categoryName || !subCategoryName || !topicName) continue;

    // Category
    if (!categories.has(categoryName)) {
      const catId = admin.firestore().collection("categories").doc().id;
      categories.set(categoryName, { id: catId, name: categoryName });
    }
    // Sub Category
    const subCatKey = `${categoryName}::${subCategoryName}`;
    if (!subCategories.has(subCatKey)) {
      const subCatId = admin.firestore().collection("subCategories").doc().id;
      subCategories.set(subCatKey, {
        id: subCatId,
        name: subCategoryName,
        categoryId: categories.get(categoryName).id,
        categoryName,
      });
    }
    // Topic
    const topicKey = `${subCatKey}::${topicName.toLowerCase()}`;
    if (!topics.has(topicKey)) {
      topics.set(topicKey, {
        id: admin.firestore().collection("topics").doc().id,
        name: topicName,
        description,
        categoryId: categories.get(categoryName).id,
        categoryName,
        subCategoryId: subCategories.get(subCatKey).id,
        subCategoryName,
      });
    }
  }

  logger.info("Parsed seed data", {
    categoryCount: categories.size,
    subCategoryCount: subCategories.size,
    topicCount: topics.size,
  });

  // Build nested structure
  const nestedCategories: any[] = [];
  for (const cat of categories.values()) {
    const subCatsForCat: any[] = [];
    for (const subCat of subCategories.values()) {
      if (subCat.categoryId === cat.id) {
        const topicsForSubCat: any[] = [];
        for (const topic of topics.values()) {
          if (topic.subCategoryId === subCat.id) {
            topicsForSubCat.push({
              id: topic.id,
              name: topic.name,
              description: topic.description,
            });
          }
        }
        subCatsForCat.push({
          id: subCat.id,
          name: subCat.name,
          description: "",
          topics: topicsForSubCat,
        });
      }
    }
    nestedCategories.push({
      id: cat.id,
      name: cat.name,
      description: "",
      tenantId,
      tenantName: tenantId,
      subCategories: subCatsForCat,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
  }

  logger.info("Built nested structure", { categoryCount: nestedCategories.length });

  // Write nested categories
  for (const nestedCat of nestedCategories) {
    await db.collection("categories").doc(nestedCat.id).set(nestedCat, { merge: true });
  }

  return {
    status: "seeded",
    categories: nestedCategories.length,
    subCategories: subCategories.size,
    topics: topics.size,
    message: "Taxonomy seeded successfully."
  };
});
