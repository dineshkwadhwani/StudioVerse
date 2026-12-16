import { collection, getDocs } from "@/lib/db/firestore";
import { httpsCallable } from "@/lib/db/functions";
import { db, functions } from "@/services/firebase";
import { sendNotificationToUser } from "@/services/notification.service";

export type ListingRequestResourceType = "program" | "event" | "assessment";
export type ListingRequestRecord = {
  id: string; tenantId: string; name: string; shortDescription: string; thumbnailUrl: string | null;
  listingPackageId: string | null; listingStatus: "none" | "requested" | "approved" | "rejected";
  publicationState: string; resourceType: ListingRequestResourceType;
};
type DecisionInput = { resourceType: ListingRequestResourceType; id: string; operatorId: string };
export async function listListingRequests(tenantId?: string): Promise<ListingRequestRecord[]> {
  const kinds = ["program", "event", "assessment"] as const;
  const snapshots = await Promise.all(kinds.map((kind) => getDocs(collection(db, `${kind}s`))));
  return snapshots.flatMap((snapshot, index) => snapshot.docs.map((entry): ListingRequestRecord => {
    const row = entry.data();
    const resourceType = kinds[index];
    return {
      id: entry.id, tenantId: String(row.tenantId ?? ""), name: String(row.name ?? "Untitled"),
      shortDescription: String(row.shortDescription ?? ""),
      thumbnailUrl: row.thumbnailUrl ?? row.assessmentImageUrl ?? null, listingPackageId: row.listingPackageId ?? null,
      listingStatus: row.listingStatus ?? (row.publicationState === "pending_publication_review" ? "requested" : "none"),
      publicationState: String(row.publicationState ?? "draft"), resourceType,
    };
  })).filter((row) => (!tenantId || row.tenantId === tenantId) &&
    (row.listingStatus === "requested" || row.publicationState === "pending_publication_review"))
    .sort((a, b) => a.name.localeCompare(b.name));
}
async function decide(args: DecisionInput, decision: "approve" | "deny"): Promise<void> {
  const { data } = await httpsCallable<object, { tenantId: string; requesterId: string; resourceName: string }>(
    functions, "manageResourcePlacement",
  )({ resourceId: args.id, resourceType: args.resourceType, mode: "listing", decision });
  try {
    await sendNotificationToUser({
      tenantId: data.tenantId, userId: data.requesterId,
      notificationType: decision === "approve" ? "promotionApproved" : "promotionDenied",
      templateVariables: {
        resourceType: `${args.resourceType} listing`, resourceName: data.resourceName,
        ...(decision === "deny" ? { reason: "Listing request denied by Super Admin" } : {}),
      }, metadata: { resourceId: args.id, resourceType: args.resourceType, source: "listingDecision" },
    });
  } catch { /* Notification delivery must not change a committed decision. */ }
}
export async function approveListingRequest(args: DecisionInput): Promise<void> { await decide(args, "approve"); }
export async function denyListingRequest(args: DecisionInput): Promise<void> { await decide(args, "deny"); }
