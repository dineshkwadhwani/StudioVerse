import * as functions from "firebase-functions/v2/https";
import * as admin from "firebase-admin";
import * as logger from "firebase-functions/logger";

const MASTER_SUPERADMIN_PHONE = "+919767676738";

type SeedType = "creditPackages" | "promotionPackages" | "listingPackages" | "botPackages" | "leadPackages";

const DEFAULT_CREDIT_PACKAGES = [
  { name: "Starter", description: "Great for getting started", credits: 20, priceInr: 500, status: "active", sortOrder: 1 },
  { name: "Player", description: "For regular platform users", credits: 50, priceInr: 1200, status: "active", sortOrder: 2 },
  { name: "Champion", description: "For power users", credits: 100, priceInr: 2000, status: "active", sortOrder: 3 },
  { name: "Pro", description: "Maximum value for growing teams", credits: 250, priceInr: 4000, status: "active", sortOrder: 4 },
  { name: "Elite", description: "Best value - full platform power", credits: 500, priceInr: 7500, status: "active", sortOrder: 5 },
];

const PROMOTION_PACKAGES = [
  {
    name: "Free Promotion Package for Program",
    description: "Free Promotion Package for Program",
    imageUrl: "",
    imagePath: "",
    resourceType: "program",
    durationValue: 1,
    durationUnit: "month",
    costCredits: 0,
    status: "active",
    sortOrder: 1,
  },
  {
    name: "Free Promotion Package for Assessment",
    description: "Free Promotion Package for Assessment",
    imageUrl: "",
    imagePath: "",
    resourceType: "assessment",
    durationValue: 1,
    durationUnit: "month",
    costCredits: 0,
    status: "active",
    sortOrder: 1,
  },
  {
    name: "Free Promotion Package for Event",
    description: "Free Promotion Package for Event",
    imageUrl: "",
    imagePath: "",
    resourceType: "event",
    durationValue: 1,
    durationUnit: "month",
    costCredits: 0,
    status: "active",
    sortOrder: 1,
  },
];

const LISTING_PACKAGES = [
  {
    name: "Free Listing Package for Program",
    description: "Free Listing Package for Program",
    imageUrl: "",
    imagePath: "",
    resourceType: "program",
    durationValue: 1,
    durationUnit: "month",
    costCredits: 0,
    status: "active",
    sortOrder: 1,
  },
  {
    name: "Free Listing Package for Assessment",
    description: "Free Listing Package for Assessment",
    imageUrl: "",
    imagePath: "",
    resourceType: "assessment",
    durationValue: 1,
    durationUnit: "month",
    costCredits: 0,
    status: "active",
    sortOrder: 1,
  },
  {
    name: "Free Listing Package for Event",
    description: "Free Listing Package for Event",
    imageUrl: "",
    imagePath: "",
    resourceType: "event",
    durationValue: 1,
    durationUnit: "month",
    costCredits: 0,
    status: "active",
    sortOrder: 1,
  },
];

const BOT_HERO_PACKAGES = [
  {
    name: "Free Bot Hero Package Basic",
    description: "Free Bot Hero Package Basic",
    imageUrl: "",
    imagePath: "",
    durationValue: 1,
    durationUnit: "weeks",
    credits: 0,
    active: true,
    sortOrder: 1,
  },
  {
    name: "Free Bot Hero Package Basic",
    description: "Free Bot Hero Package Basic",
    imageUrl: "",
    imagePath: "",
    durationValue: 1,
    durationUnit: "weeks",
    credits: 5,
    active: true,
    sortOrder: 2,
  },
];

const LEAD_PACKAGES = [
  {
    name: "Company Lead",
    userType: "company",
    enabled: true,
    leadFee: 1,
    description: "Lead package for company users",
    sortOrder: 1,
  },
  {
    name: "Coach Lead",
    userType: "professional",
    enabled: true,
    leadFee: 1,
    description: "Lead package for coach users",
    sortOrder: 2,
  },
  {
    name: "Individual Lead",
    userType: "individual",
    enabled: true,
    leadFee: 1,
    description: "Lead package for individual users",
    sortOrder: 3,
  },
];

function buildPackageRows(
  db: admin.firestore.Firestore,
  uid: string | undefined,
  tenantId: string,
  source: Record<string, unknown>[],
): Record<string, unknown>[] {
  const now = new Date();
  return source.map((pkg) => ({
    id: db.collection("earningPackages").doc().id,
    ...pkg,
    tenantId,
    createdBy: uid || "system",
    updatedBy: uid || "system",
    createdAt: now,
    updatedAt: now,
  }));
}

function getArrayCount(data: Record<string, unknown> | undefined, key: SeedType): number {
  const value = data?.[key];
  return Array.isArray(value) ? value.length : 0;
}

async function assertSuperAdminOrThrow(
  db: admin.firestore.Firestore,
  request: any,
): Promise<string | undefined> {
  const uid = request?.auth?.uid as string | undefined;
  const token = request?.auth?.token as Record<string, unknown> | undefined;
  const tokenRole = typeof token?.role === "string" ? token.role.trim().toLowerCase() : "";
  const tokenPhone = typeof token?.phone_number === "string" ? token.phone_number.trim() : "";
  const hasSuperadminClaim = token?.superadmin === true || tokenRole === "superadmin" || tokenRole === "super-admin";
  const isMasterSuperadminPhone = tokenPhone === MASTER_SUPERADMIN_PHONE;

  let isSuperAdmin = hasSuperadminClaim || isMasterSuperadminPhone;
  if (!isSuperAdmin && uid) {
    const userDoc = await db.collection("users").doc(uid).get();
    const userData = userDoc.data() as { userType?: string; role?: string } | undefined;
    const userType = (userData?.userType ?? "").trim().toLowerCase();
    const role = (userData?.role ?? "").trim().toLowerCase();
    isSuperAdmin =
      userType === "superadmin" || userType === "super-admin" ||
      role === "superadmin" || role === "super-admin";
  }

  if (!isSuperAdmin) {
    throw new functions.HttpsError("permission-denied", "Only superadmins can seed earning packages.");
  }

  return uid;
}

async function seedOneEarningPackageType(args: {
  db: admin.firestore.Firestore;
  uid: string | undefined;
  tenantId: string;
  seedType: SeedType;
}): Promise<{
  status: "seeded" | "already-exists";
  creditPackages: number;
  listingPackages: number;
  promotionPackages: number;
  botPackages: number;
  leadFees: number;
  message: string;
}> {
  const { db, uid, tenantId, seedType } = args;

  const docRef = db.collection("earningPackages").doc(tenantId);
  const existingSnap = await docRef.get();
  const existingData = existingSnap.exists ? (existingSnap.data() as Record<string, unknown>) : undefined;

  const existingCount = getArrayCount(existingData, seedType);
  if (existingCount > 0) {
    return {
      status: "already-exists",
      creditPackages: getArrayCount(existingData, "creditPackages"),
      listingPackages: getArrayCount(existingData, "listingPackages"),
      promotionPackages: getArrayCount(existingData, "promotionPackages"),
      botPackages: getArrayCount(existingData, "botPackages"),
      leadFees: Array.isArray(existingData?.leadFees) ? existingData!.leadFees.length : 0,
      message: `${seedType} already seeded.`,
    };
  }

  let updateData: Record<string, unknown>;
  if (seedType === "creditPackages") {
    updateData = { creditPackages: buildPackageRows(db, uid, tenantId, DEFAULT_CREDIT_PACKAGES) };
  } else if (seedType === "promotionPackages") {
    updateData = { promotionPackages: buildPackageRows(db, uid, tenantId, PROMOTION_PACKAGES) };
  } else if (seedType === "listingPackages") {
    updateData = { listingPackages: buildPackageRows(db, uid, tenantId, LISTING_PACKAGES) };
  } else if (seedType === "botPackages") {
    updateData = { botPackages: buildPackageRows(db, uid, tenantId, BOT_HERO_PACKAGES) };
  } else {
    updateData = { leadPackages: buildPackageRows(db, uid, tenantId, LEAD_PACKAGES) };
  }

  await docRef.set({
    tenantId,
    ...updateData,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    createdAt: existingSnap.exists
      ? (existingData?.createdAt ?? admin.firestore.FieldValue.serverTimestamp())
      : admin.firestore.FieldValue.serverTimestamp(),
  }, { merge: true });

  const updatedSnap = await docRef.get();
  const updatedData = updatedSnap.exists ? (updatedSnap.data() as Record<string, unknown>) : {};

  return {
    status: "seeded",
    creditPackages: getArrayCount(updatedData, "creditPackages"),
    listingPackages: getArrayCount(updatedData, "listingPackages"),
    promotionPackages: getArrayCount(updatedData, "promotionPackages"),
    botPackages: getArrayCount(updatedData, "botPackages"),
    leadFees: Array.isArray(updatedData.leadFees) ? updatedData.leadFees.length : 0,
    message: `${seedType} seeded successfully.`,
  };
}

function buildSingleTypeCallable(seedType: SeedType) {
  return functions.onCall({ region: "asia-south1" }, async (request: any) => {
    const db = admin.firestore();
    const uid = await assertSuperAdminOrThrow(db, request);
    const tenantId = request?.data?.tenantId as string | undefined;

    if (!tenantId) {
      throw new functions.HttpsError("invalid-argument", "tenantId is required");
    }

    logger.info("seedEarningPackages single-type request", {
      uidPresent: Boolean(uid),
      tenantId,
      seedType,
    });

    return seedOneEarningPackageType({ db, uid, tenantId, seedType });
  });
}

export const seedEarningPackages = functions.onCall({
  region: "asia-south1",
}, async (request: any) => {
  const db = admin.firestore();
  const uid = await assertSuperAdminOrThrow(db, request);

  const tenantId = request?.data?.tenantId as string | undefined;
  const seedType = request?.data?.seedType as SeedType | undefined;

  if (!tenantId) {
    throw new functions.HttpsError("invalid-argument", "tenantId is required");
  }

  if (!seedType || !["creditPackages", "promotionPackages", "listingPackages", "botPackages", "leadPackages"].includes(seedType)) {
    throw new functions.HttpsError("invalid-argument", "Valid seedType is required");
  }

  logger.info("seedEarningPackages legacy request", { uidPresent: Boolean(uid), tenantId, seedType });
  return seedOneEarningPackageType({ db, uid, tenantId, seedType });
});

export const seedCreditPackages = buildSingleTypeCallable("creditPackages");
export const seedPromotionPackages = buildSingleTypeCallable("promotionPackages");
export const seedListingPackages = buildSingleTypeCallable("listingPackages");
export const seedBotPackages = buildSingleTypeCallable("botPackages");
export const seedLeadPackages = buildSingleTypeCallable("leadPackages");
