import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FnCaller } from "@/server/functions/types";

const mock = vi.hoisted(() => ({ rows: new Map<string, Record<string, unknown>>() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/firestore", () => ({
  collection: (_db: unknown, table: string) => ({ table }),
  doc: (db: { table?: string }, tableOrId?: string, id?: string) => db.table
    ? { table: db.table, id: tableOrId ?? crypto.randomUUID() }
    : { table: tableOrId, id: id ?? crypto.randomUUID() },
  serverTimestamp: () => new Date("2026-01-01"),
}));
vi.mock("@/server/db", () => {
  const key = (ref: { table: string; id: string }) => `${ref.table}/${ref.id}`;
  return { adminDb: {
    addDoc: async () => ({}),
    runTransaction: async (_db: unknown, run: (tx: unknown) => Promise<void>) => {
      const writes: Array<() => void> = [];
      await run({
        get: async (ref: { table: string; id: string }) => {
          const row = mock.rows.get(key(ref));
          return { exists: () => !!row, data: () => row && { ...row } };
        },
        set: (ref: { table: string; id: string }, value: Record<string, unknown>, options?: { merge: boolean }) => {
          writes.push(() => mock.rows.set(key(ref), { ...(options?.merge ? mock.rows.get(key(ref)) : {}), ...value }));
        },
      });
      writes.forEach((write) => write());
    },
  } };
});

import { createProgram, updateProgram } from "@/server/functions/content/programs";
import { createEvent, updateEvent } from "@/server/functions/content/events";
import { createAssessment, updateAssessment } from "@/server/functions/content/assessments";

const tenantId = "training-studio";
const caller = (uid = "creator", userType: "company" | "professional" | "individual" | "superadmin" = "professional"): FnCaller => ({
  uid, email: null, profile: { id: uid, tenantId: userType === "superadmin" ? "platform" : tenantId, userType, status: "active", fullName: "", associatedCompanyId: null },
});
const base = {
  id: "resource", tenantId, tenantIds: [tenantId], name: "Title", shortDescription: "Summary", longDescription: "Description",
  creditsRequired: 5, status: "draft", promoted: false, promotionStatus: "none", listingStatus: "none",
  ownershipScope: "platform", ownerEntityId: null, visibility: "private", catalogVisibility: "professional_only", publicationState: "draft",
};
const program = { ...base, deliveryType: "course", durationValue: 1, durationUnit: "hours", details: "Details", thumbnailUrl: "https://example.test/image", thumbnailPath: "image" };
const event = { ...base, eventType: "webinar", locationAddress: "Online", locationCity: "Online", eventDate: "2027-01-01", eventTime: "10:00", eventDateTime: "2027-01-01T10:00:00Z", details: "", cost: 0 };
const assessment = { ...base, ownershipScope: "platform", ownerEntityId: "", publicationState: "unpublished", assessmentType: "quiz", renderStyle: "quiz", reportStyle: "summary", questionBankCount: 1, questionsPerAttempt: 1, generatedQuestions: [{ questionText: "Question?" }] };

beforeEach(() => mock.rows.clear());

describe.each([
  ["program", "programs", createProgram, updateProgram, program],
  ["event", "events", createEvent, updateEvent, event],
] as const)("%s catalog writes", (_label, table, create, update, input) => {
  it("derives creator ownership and blocks cross-studio and unapproved publication", async () => {
    const inactive = caller();
    inactive.profile!.status = "inactive";
    await expect(create(input, inactive)).rejects.toMatchObject({ code: "permission-denied" });
    await expect(create(input, caller("individual", "individual"))).rejects.toMatchObject({ code: "permission-denied" });
    await expect(create({ ...input, tenantIds: [tenantId, "coaching-studio"] }, caller())).rejects.toMatchObject({ code: "permission-denied" });
    await expect(create({ ...input, promoted: true, promotionStatus: "promoted", promotionPackageId: "p" }, caller())).rejects.toMatchObject({ code: "failed-precondition" });
    await expect(create({ ...input, listingStatus: "approved", listingPackageId: "p" }, caller("admin", "superadmin"))).rejects.toMatchObject({ code: "failed-precondition" });
    await expect(create({ ...input, status: "published", publicationState: "published", visibility: "public" }, caller())).rejects.toMatchObject({ code: "permission-denied" });
    await create(input, caller());
    expect(mock.rows.get(`${table}/resource`)).toMatchObject({ tenantId, createdBy: "creator", ownerEntityId: "creator", ownershipScope: "professional" });
  });

  it("enforces ownership and preserves paid placement during ordinary edits", async () => {
    await create(input, caller());
    const row = mock.rows.get(`${table}/resource`)!;
    Object.assign(row, { promotionStatus: "requested", promotionPackageId: "package-1", promotionCharge: { creditsDeducted: 3 }, promotionChargeTxId: "charge-1", listingStatus: "requested", listingPackageId: "listing-1", publicationState: "pending_publication_review" });
    await expect(update(input, caller("other"))).rejects.toMatchObject({ code: "permission-denied" });
    await expect(update({ ...input, tenantId: "coaching-studio", tenantIds: ["coaching-studio"] }, caller())).rejects.toMatchObject({ code: "permission-denied" });
    await expect(update({ ...input, creditsRequired: 1 }, caller())).rejects.toMatchObject({ code: "failed-precondition" });
    await update({ ...input, name: "Edited" }, caller());
    expect(mock.rows.get(`${table}/resource`)).toMatchObject({ name: "Edited", creditsRequired: 5, promotionStatus: "requested", promotionPackageId: "package-1", promotionChargeTxId: "charge-1", listingStatus: "requested", listingPackageId: "listing-1", publicationState: "pending_publication_review" });
  });

  it("allows a creator to submit a pending promotion for the trusted placement workflow", async () => {
    await create({ ...input, promotionStatus: "requested", promotionPackageId: "package-1" }, caller());
    expect(mock.rows.get(`${table}/resource`)).toMatchObject({
      promoted: false, promotionStatus: "requested", promotionPackageId: "package-1",
    });
  });

  it("allows publication within a private workspace but not promotion or listing bypass", async () => {
    await create({ ...input, status: "published", publicationState: "published" }, caller());
    expect(mock.rows.get(`${table}/resource`)).toMatchObject({
      visibility: "private", catalogVisibility: "professional_only", status: "published",
      publicationState: "published", listingStatus: "none", promoted: false,
    });
  });

  it("allows an owner to publish an existing unplaced private draft", async () => {
    await create(input, caller());
    await update({ ...input, status: "published", publicationState: "published" }, caller());
    expect(mock.rows.get(`${table}/resource`)).toMatchObject({
      visibility: "private", status: "published", publicationState: "published", listingStatus: "none",
    });
  });

  it("does not turn a private draft into a published public listing", async () => {
    await create(input, caller());
    await expect(update({
      ...input, status: "published", publicationState: "published", visibility: "public",
    }, caller())).rejects.toMatchObject({ code: "permission-denied" });
  });

  it("cannot privately publish a pending paid promotion by concealing its stored placement", async () => {
    await create({ ...input, promotionStatus: "requested", promotionPackageId: "package-1" }, caller());
    await expect(update({ ...input, status: "published", publicationState: "published" }, caller()))
      .rejects.toMatchObject({ code: "permission-denied" });
  });

  it("validates publication requirements before a listing can enter the approval queue", async () => {
    await expect(create({
      ...input, shortDescription: "", listingStatus: "requested", listingPackageId: "listing-1",
      publicationState: "pending_publication_review",
    }, caller())).rejects.toMatchObject({ code: "invalid-argument" });
  });

  it("does not turn a previously published private resource public without approval", async () => {
    await create(input, caller());
    Object.assign(mock.rows.get(`${table}/resource`)!, { status: "published", publicationState: "published", visibility: "private" });
    await expect(update({
      ...input, visibility: "public", catalogVisibility: "tenant_wide",
    }, caller())).rejects.toMatchObject({ code: "permission-denied" });
  });
});

describe("assessment catalog writes", () => {
  it("allows only superadmins and preserves existing financial placement", async () => {
    await expect(createAssessment(assessment, caller())).rejects.toMatchObject({ code: "permission-denied" });
    await createAssessment(assessment, caller("admin", "superadmin"));
    Object.assign(mock.rows.get("assessments/resource")!, { promotionStatus: "requested", promotionPackageId: "package-1", promotionChargeTxId: "charge-1" });
    await updateAssessment({ ...assessment, name: "Edited", generatedQuestions: [] }, caller("admin", "superadmin"));
    expect(mock.rows.get("assessments/resource")).toMatchObject({ name: "Edited", promotionStatus: "requested", promotionPackageId: "package-1", promotionChargeTxId: "charge-1", creditsRequired: 5 });
  });
});
