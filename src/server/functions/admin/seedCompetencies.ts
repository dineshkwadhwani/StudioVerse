import "server-only";
import { adminDb } from "@/server/db";
import { collection, doc, query, serverTimestamp, where } from "@/lib/db/firestore";
import { COMPETENCY_TEMPLATES } from "@/config/competency-templates";
import { FnError, requireSuperadmin, str, type FnHandler } from "@/server/functions/types";

export const seedCompetencies: FnHandler = async (data, caller) => {
  requireSuperadmin(caller);

  const tenantId = str(data.tenantId);
  if (!tenantId) throw new FnError("invalid-argument", "tenantId is required");

  const existingSnapshot = await adminDb.getDocs(query(collection({}, "competency"), where("tenantId", "==", tenantId)));
  const existingIds = new Set(existingSnapshot.docs.map((d) => d.id));

  let added = 0;
  let skipped = 0;
  const batch = adminDb.writeBatch({});

  for (const competency of COMPETENCY_TEMPLATES) {
    const docId = `${tenantId}__${competency.id}`;
    if (existingIds.has(docId)) {
      skipped += 1;
      continue;
    }
    batch.set(doc({}, "competency", docId), {
      tenantId,
      name: competency.name,
      sortOrder: competency.sortOrder,
      levels: competency.levels,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    added += 1;
  }

  if (added > 0) await batch.commit();

  return { added, skipped, total: COMPETENCY_TEMPLATES.length };
};
