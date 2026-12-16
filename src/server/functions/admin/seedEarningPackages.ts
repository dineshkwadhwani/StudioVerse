import "server-only";
import { randomUUID } from "node:crypto";
import { adminDb } from "@/server/db";
import { doc, serverTimestamp } from "@/lib/db/firestore";
import { FnError, requireSuperadmin, str, type FnCaller, type FnHandler } from "@/server/functions/types";

type SeedType = "creditPackages" | "promotionPackages" | "listingPackages" | "botPackages" | "leadPackages";

const SEED_TYPES: SeedType[] = ["creditPackages", "promotionPackages", "listingPackages", "botPackages", "leadPackages"];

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

function buildPackageRows(uid: string, tenantId: string, source: Record<string, unknown>[]): Record<string, unknown>[] {
  const now = new Date();
  return source.map((pkg) => ({
    id: randomUUID(),
    ...pkg,
    tenantId,
    createdBy: uid || "system",
    updatedBy: uid || "system",
    createdAt: now,
    updatedAt: now,
  }));
}

function getArrayCount(data: Record<string, unknown> | undefined, key: string): number {
  const value = data?.[key];
  return Array.isArray(value) ? value.length : 0;
}

const SOURCES: Record<SeedType, Record<string, unknown>[]> = {
  creditPackages: DEFAULT_CREDIT_PACKAGES,
  promotionPackages: PROMOTION_PACKAGES,
  listingPackages: LISTING_PACKAGES,
  botPackages: BOT_HERO_PACKAGES,
  leadPackages: LEAD_PACKAGES,
};

async function seedOneEarningPackageType(uid: string, tenantId: string, seedType: SeedType) {
  const ref = doc({}, "earningPackages", tenantId);
  const existingSnap = await adminDb.getDoc(ref);
  const existingData = existingSnap.exists() ? (existingSnap.data() as Record<string, unknown>) : undefined;

  if (getArrayCount(existingData, seedType) > 0) {
    return {
      status: "already-exists" as const,
      creditPackages: getArrayCount(existingData, "creditPackages"),
      listingPackages: getArrayCount(existingData, "listingPackages"),
      promotionPackages: getArrayCount(existingData, "promotionPackages"),
      botPackages: getArrayCount(existingData, "botPackages"),
      leadFees: getArrayCount(existingData, "leadFees"),
      message: `${seedType} already seeded.`,
    };
  }

  await adminDb.setDoc(
    ref,
    {
      tenantId,
      [seedType]: buildPackageRows(uid, tenantId, SOURCES[seedType]),
      updatedAt: serverTimestamp(),
      createdAt: existingSnap.exists() ? (existingData?.createdAt ?? serverTimestamp()) : serverTimestamp(),
    },
    { merge: true },
  );

  const updatedSnap = await adminDb.getDoc(ref);
  const updatedData = updatedSnap.exists() ? (updatedSnap.data() as Record<string, unknown>) : {};

  return {
    status: "seeded" as const,
    creditPackages: getArrayCount(updatedData, "creditPackages"),
    listingPackages: getArrayCount(updatedData, "listingPackages"),
    promotionPackages: getArrayCount(updatedData, "promotionPackages"),
    botPackages: getArrayCount(updatedData, "botPackages"),
    leadFees: getArrayCount(updatedData, "leadFees"),
    message: `${seedType} seeded successfully.`,
  };
}

function singleTypeHandler(seedType: SeedType): FnHandler {
  return async (data: Record<string, unknown>, caller: FnCaller) => {
    requireSuperadmin(caller);
    const tenantId = str(data.tenantId);
    if (!tenantId) throw new FnError("invalid-argument", "tenantId is required");
    return seedOneEarningPackageType(caller.uid, tenantId, seedType);
  };
}

export const seedEarningPackages: FnHandler = async (data, caller) => {
  requireSuperadmin(caller);
  const tenantId = str(data.tenantId);
  const seedType = str(data.seedType) as SeedType;
  if (!tenantId) throw new FnError("invalid-argument", "tenantId is required");
  if (!SEED_TYPES.includes(seedType)) throw new FnError("invalid-argument", "Valid seedType is required");
  return seedOneEarningPackageType(caller.uid, tenantId, seedType);
};

export const seedCreditPackages = singleTypeHandler("creditPackages");
export const seedPromotionPackages = singleTypeHandler("promotionPackages");
export const seedListingPackages = singleTypeHandler("listingPackages");
export const seedBotPackages = singleTypeHandler("botPackages");
export const seedLeadPackages = singleTypeHandler("leadPackages");
