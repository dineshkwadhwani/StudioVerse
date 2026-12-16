import "server-only";
import { adminDb } from "@/server/db";
import { doc, serverTimestamp } from "@/lib/db/firestore";
import { FnError, requireSuperadmin, str, type FnHandler } from "@/server/functions/types";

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

export const seedLanguages: FnHandler = async (data, caller) => {
  requireSuperadmin(caller);

  const tenantId = str(data.tenantId);
  if (!tenantId) throw new FnError("invalid-argument", "tenantId is required");

  const ref = doc({}, "languages", tenantId);
  const existing = await adminDb.getDoc(ref);
  const existingItems = (existing.data()?.items as unknown[] | undefined) ?? [];

  if (existingItems.length === LANGUAGES.length) {
    return { added: 0, skipped: LANGUAGES.length, total: LANGUAGES.length };
  }

  await adminDb.setDoc(ref, {
    items: [...LANGUAGES].sort((a, b) => a.name.localeCompare(b.name)),
    updatedAt: serverTimestamp(),
  });

  return { added: LANGUAGES.length, skipped: 0, total: LANGUAGES.length };
};
