import * as functions from "firebase-functions/v2/https";
import * as admin from "firebase-admin";
import * as logger from "firebase-functions/logger";

const MASTER_SUPERADMIN_PHONE = "+919767676738";

const LANGUAGES = [
  { code: "en", name: "English" },
  { code: "hi", name: "Hindi" },
  { code: "es", name: "Spanish" },
  { code: "fr", name: "French" },
  { code: "de", name: "German" },
  { code: "zh", name: "Chinese" },
  { code: "ar", name: "Arabic" },
  { code: "ru", name: "Russian" },
  { code: "pt", name: "Portuguese" },
  { code: "ja", name: "Japanese" },
  { code: "bn", name: "Bengali" },
  { code: "pa", name: "Punjabi" },
  { code: "mr", name: "Marathi" },
  { code: "te", name: "Telugu" },
  { code: "ta", name: "Tamil" },
  { code: "ur", name: "Urdu" },
  { code: "gu", name: "Gujarati" },
  { code: "kn", name: "Kannada" },
  { code: "ml", name: "Malayalam" },
  { code: "or", name: "Odia" },
  { code: "tr", name: "Turkish" },
  { code: "it", name: "Italian" },
  { code: "ko", name: "Korean" },
  { code: "vi", name: "Vietnamese" },
  { code: "fa", name: "Persian" },
  { code: "pl", name: "Polish" },
  { code: "uk", name: "Ukrainian" },
  { code: "ro", name: "Romanian" },
  { code: "nl", name: "Dutch" },
  { code: "el", name: "Greek" },
];

export const seedLanguages = functions.onCall({
  region: "asia-south1",
}, async (request: any) => {
  const db = admin.firestore();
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
    throw new functions.HttpsError("permission-denied", "Only superadmins can seed languages.");
  }

  const tenantId = request?.data?.tenantId as string | undefined;
  if (!tenantId) {
    throw new functions.HttpsError("invalid-argument", "tenantId is required");
  }

  logger.info("seedLanguages auth check", { uidPresent: Boolean(uid), isSuperAdmin, tenantId });

  const itemsDocRef = db.collection("languages").doc(tenantId);
  const existing = await itemsDocRef.get();
  const existingData = existing.data() as { items?: Array<{code: string; name: string}> } | undefined;
  const existingItems = existingData?.items ?? [];

  if (existingItems.length === LANGUAGES.length) {
    return { added: 0, skipped: LANGUAGES.length, total: LANGUAGES.length };
  }

  await itemsDocRef.set({
    items: LANGUAGES.sort((a, b) => a.name.localeCompare(b.name)),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  });

  return { added: LANGUAGES.length, skipped: 0, total: LANGUAGES.length };
});
