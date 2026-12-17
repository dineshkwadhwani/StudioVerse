import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FnCaller } from "@/server/functions/types";

const mocks = vi.hoisted(() => ({
  rows: new Map<string, Record<string, unknown>>(),
  membership: vi.fn(),
  writes: [] as Array<{ path: string; data: Record<string, unknown> }>,
  nextId: 0,
}));
vi.mock("server-only", () => ({}));
vi.mock("@/server/tenant-membership", () => ({ getActiveTenantMembership: mocks.membership }));
vi.mock("@/lib/db/firestore", () => ({
  collection: (_db: unknown, name: string) => name,
  doc: (dbOrCollection: unknown, table?: string, id?: string) =>
    typeof dbOrCollection === "string"
      ? { path: `${dbOrCollection}/${++mocks.nextId}`, id: String(mocks.nextId) }
      : { path: `${table}/${id}`, id },
  query: (table: string, ...filters: unknown[]) => ({ table, filters }),
  where: (field: string, operator: string, value: unknown) => ({ field, operator, value }),
  serverTimestamp: () => "now",
  TREASURY_OWNER_USER_ID: "9767676738",
}));
vi.mock("@/server/db", () => {
  const snapshot = (ref: { path: string; id: string }) => ({
    id: ref.id,
    exists: () => mocks.rows.has(ref.path),
    data: () => mocks.rows.get(ref.path),
  });
  return {
    adminDb: {
      addDoc: vi.fn(async () => ({})),
      getDoc: vi.fn(async (ref: { path: string; id: string }) => snapshot(ref)),
      setDoc: vi.fn(async (ref: { path: string }, data: Record<string, unknown>) => {
        mocks.rows.set(ref.path, data);
      }),
      getDocs: vi.fn(async (request: {
        table: string;
        filters: Array<{ field: string; value: unknown; operator: string }>;
      }) => ({
        docs: [...mocks.rows.entries()]
          .filter(([path, row]) => path.startsWith(`${request.table}/`) &&
            request.filters.every((filter) => filter.operator === "in"
              ? (filter.value as unknown[]).includes(row[filter.field]) : row[filter.field] === filter.value))
          .map(([path]) => snapshot({ path, id: path.split("/")[1] })),
      })),
      runTransaction: vi.fn(async (_db: unknown, callback: (tx: unknown) => Promise<unknown>) => {
        const writes: Array<{ path: string; data: Record<string, unknown> }> = [];
        const tx = {
          get: async (ref: { path: string; id: string }) => snapshot(ref),
          set: (ref: { path: string }, data: Record<string, unknown>) => writes.push({ path: ref.path, data }),
          update: (ref: { path: string }, data: Record<string, unknown>) => writes.push({ path: ref.path, data }),
        };
        const result = await callback(tx);
        for (const write of writes) {
          mocks.rows.set(write.path, { ...mocks.rows.get(write.path), ...write.data });
          mocks.writes.push(write);
        }
        return result;
      }),
    },
  };
});

import {
  allocateMemberCoins,
  debitMemberCredits,
  decideMemberCashout,
  decideMemberCoinRequest,
  initializeMemberWallet,
  submitMemberCashout,
  submitMemberCoinRequest,
} from "@/server/functions/wallets/mutations";
import { createMemberAssignment, createMemberCohortAssignment } from "@/server/functions/wallets/assignments";
import { manageResourcePlacement, submitMemberBotHero, decideMemberBotHero } from "@/server/functions/wallets/placements";
import { updateAssessment } from "@/server/functions/content/assessments";
import { createMemberDevelopmentPlan, updateMemberDevelopmentPlan } from "@/server/functions/wallets/development";
import { issueProfileCompletionReward } from "@/server/functions/wallets/handlers";

const studio = "training-studio";
const operationId = "operation-1234567890";
const caller = (uid = "professional", userType = "individual"): FnCaller => ({
  uid, email: `${uid}@example.invalid`,
  profile: {
    id: uid, tenantId: studio, userType: userType as "individual",
    status: "active", fullName: uid, associatedCompanyId: null,
  },
});
const activeMember = (userType: string, associatedCompanyId: string | null = null) => ({
  userType, associatedCompanyId, associatedProfessionalId: null, companyName: null,
});
const wallet = (userId: string, availableCoins: number) => ({
  userId, tenantId: studio, userType: "individual", userName: userId,
  availableCoins, utilizedCoins: 0, totalIssuedCoins: availableCoins,
});

function activityFixture(amount = 7) {
  mocks.rows.set("programs/program", {
    tenantId: studio, status: "published", name: "Trusted program", creditsRequired: amount,
    createdBy: "professional", ownerEntityId: "professional", ownershipScope: "professional", visibility: "public",
  });
  mocks.rows.set(`wallets/${studio}::professional`, wallet("professional", 30));
  return { tenantId: studio, activityType: "program", activityId: "program", operationId, assigneeId: "company" };
}
function placementFixture() {
  const args = activityFixture();
  mocks.rows.set("programs/program", {
    ...mocks.rows.get("programs/program"), promotionStatus: "requested", promotionPackageId: "promotion",
    listingStatus: "requested", listingPackageId: "listing",
  });
  for (const kind of ["promotion", "listing"]) {
    mocks.rows.set(`${kind}Packages/${kind}`, {
      tenantId: studio, resourceType: "program", status: "active", name: "Trusted package",
      costCredits: 8, durationValue: 1, durationUnit: "weeks",
    });
  }
  return { ...args, resourceType: "program", resourceId: "program", mode: "promotion", decision: "submit" };
}
function botFixture() {
  mocks.rows.set("users/independent", { fullName: "Trusted professional", profilePhotoUrl: "https://example.invalid/avatar.png" });
  mocks.rows.set(`wallets/${studio}::independent`, wallet("independent", 30));
  mocks.rows.set(`earningPackages/${studio}`, {
    botPackages: [{ id: "bot", name: "Trusted bot", credits: 9, active: true, durationValue: 1, durationUnit: "weeks" }],
  });
  return { tenantId: studio, packageId: "bot", operationId, credits: 0 };
}

beforeEach(() => {
  mocks.rows.clear();
  mocks.writes.length = 0;
  mocks.nextId = 0;
  mocks.membership.mockReset().mockImplementation(async (id: string, tenantId: string) => {
    if (tenantId !== studio) return null;
    if (id === "company") return activeMember("company");
    if (id === "professional") return activeMember("professional", "company");
    if (id === "independent") return activeMember("professional");
    return null;
  });
  for (const id of ["company", "professional", "independent"]) {
    mocks.rows.set(`users/${id}`, { fullName: id, userType: "individual", tenantId: "coaching-studio", status: "inactive" });
  }
  mocks.rows.set(`tenants/${studio}`, { walletConfig: { cashout: { minimumCredits: 1, creditCost: 25, cashbackPercentage: 80 } } });
});

describe("trusted wallet mutations", () => {
  it("initializes the caller's wallet using the requested membership, not client/profile roles", async () => {
    await initializeMemberWallet({ userId: "professional", tenantId: studio, userType: "company", initialCoins: 500 }, caller());
    expect(mocks.rows.get(`wallets/${studio}::professional`)).toMatchObject({
      tenantId: studio, userId: "professional", userType: "professional", availableCoins: 0,
    });

    expect(mocks.writes.filter((write) => write.path.startsWith("walletTransactions/"))).toHaveLength(0);
    await expect(initializeMemberWallet({ userId: "company", tenantId: studio }, caller()))
      .rejects.toMatchObject({ code: "permission-denied" });
  });
});

describe("trusted assignment charging", () => {
  it("uses the current program price for new assignments without changing existing charges", async () => {
    const args = activityFixture(7);
    const first = await createMemberAssignment(args, caller()) as { assignmentId: string };
    mocks.rows.set("programs/program", { ...mocks.rows.get("programs/program"), creditsRequired: 2 });
    await createMemberAssignment(args, caller());
    const second = await createMemberAssignment({ ...args, operationId: "another-operation-123456" }, caller()) as { assignmentId: string };

    expect(mocks.rows.get(`assignments/${first.assignmentId}`)).toMatchObject({ creditsRequired: 7, coinsDeducted: 7 });
    expect(mocks.rows.get(`assignments/${second.assignmentId}`)).toMatchObject({ creditsRequired: 2, coinsDeducted: 2 });
    expect(mocks.rows.get(`wallets/${studio}::professional`)?.availableCoins).toBe(21);
  });

  it("uses the activity's saved cost and membership role and makes retry atomic", async () => {
    const args = { ...activityFixture(), creditsRequired: 0, assignerId: "forged", assignerName: "Forged" };
    const first = await createMemberAssignment(args, caller()) as { assignmentId: string };
    await createMemberAssignment(args, caller());
    expect(mocks.rows.get(`wallets/${studio}::professional`)?.availableCoins).toBe(23);
    expect(mocks.rows.get(`assignments/${first.assignmentId}`)).toMatchObject({
      assignerId: "professional", assignerName: "professional", coinsDeducted: 7,
    });
    const debits = [...mocks.rows.values()].filter((row) => row.source === "assignment");
    expect(debits).toHaveLength(1);
    expect(debits[0]).toMatchObject({ userType: "professional", activityId: "program", activityType: "program" });
    await expect(createMemberAssignment({ ...args, assigneeId: "independent" }, caller())).rejects.toMatchObject({ code: "failed-precondition" });
  });
  it("rejects inactive targets and rolls back an unaffordable assignment and invitation", async () => {
    const args = activityFixture(31);
    await expect(createMemberAssignment({ ...args, assigneeId: "outsider" }, caller())).rejects.toMatchObject({ code: "permission-denied" });
    await expect(createMemberAssignment({
      ...args, assigneeId: "notfound-new", assigneeEmail: "new@example.invalid", assigneeFullName: "New User",
    }, caller())).rejects.toMatchObject({ code: "failed-precondition" });
    expect(mocks.writes).toHaveLength(0);
    expect(mocks.rows.get(`wallets/${studio}::professional`)?.availableCoins).toBe(30);
  });
  it("persists pending invite assignments with a null UUID and the actor's studio role", async () => {
    const args = activityFixture();
    const result = await createMemberAssignment({
      ...args, assigneeId: "notfound-new", assigneeEmail: "new@example.invalid", assigneeFullName: "New User",
    }, caller()) as { assignmentId: string };
    expect(mocks.rows.get(`assignments/${result.assignmentId}`)).toMatchObject({ assigneeId: null, assigneeEmail: "new@example.invalid" });
    expect([...mocks.rows.entries()].find(([path]) => path.startsWith("invitations/"))?.[1])
      .toMatchObject({ createdByRole: "professional", associatedProfessionalId: "professional", userType: "individual" });
  });
  it("does not grant access to another studio's activity, even when the caller can afford it", async () => {
    const args = activityFixture();
    mocks.rows.set("programs/program", { ...mocks.rows.get("programs/program"), tenantId: "other-studio" });
    await expect(createMemberAssignment(args, caller())).rejects.toMatchObject({ code: "permission-denied" });
    expect(mocks.writes).toHaveLength(0);
  });
  it("charges a validated cohort as one transaction and excludes pending invitations", async () => {
    const args = activityFixture();
    mocks.rows.set("cohorts/cohort", { tenantId: studio, status: "active", professionalId: "professional", name: "Cohort" });
    mocks.rows.set("cohortMembers/1", { cohortId: "cohort", individualUserId: "individual-1" });
    mocks.rows.set("cohortMembers/2", { cohortId: "cohort", individualUserId: "individual-2" });
    mocks.rows.set("cohortMembers/3", { cohortId: "cohort", individualUserId: "pending" });
    mocks.rows.set("invitations/pending", { tenantId: studio, status: "pending" });
    for (const id of ["individual-1", "individual-2"]) mocks.rows.set(`users/${id}`, { fullName: id });
    const priorMembership = mocks.membership.getMockImplementation()!;
    mocks.membership.mockImplementation(async (id: string, tenantId: string) =>
      id.startsWith("individual-") && tenantId === studio ? activeMember("individual") : priorMembership(id, tenantId));
    const result = await createMemberCohortAssignment({ ...args, cohortId: "cohort" }, caller()) as { assignmentCount: number };
    await createMemberCohortAssignment({ ...args, cohortId: "cohort" }, caller());
    expect(result.assignmentCount).toBe(2);
    expect(mocks.rows.get(`wallets/${studio}::professional`)?.availableCoins).toBe(16);
    expect([...mocks.rows.keys()].filter((path) => path.startsWith("assignments/"))).toHaveLength(2);
    await expect(createMemberCohortAssignment({ ...args, cohortId: "cohort", activityId: "other" }, caller()))
      .rejects.toMatchObject({ code: "failed-precondition" });
  });
});

describe("trusted listing and promotion decisions", () => {
  it("requests and approves both placements on an existing platform assessment without charging twice", async () => {
    const admin = caller("admin", "superadmin");
    const assessment = {
      id: "assessment", tenantId: studio, tenantIds: [studio], name: "Assessment",
      ownershipScope: "platform", ownerEntityId: "", createdBy: "admin",
      assessmentType: "quiz", renderStyle: "single-choice", reportStyle: "summary",
      creditsRequired: 5, questionBankCount: 1, questionsPerAttempt: 1,
      visibility: "public", status: "draft", publicationState: "unpublished",
      promoted: false, promotionStatus: "none", promotionPackageId: null,
      listingStatus: "none", listingPackageId: null, generatedQuestions: [],
    };
    mocks.rows.set("users/admin", { userType: "superadmin", status: "active" });
    mocks.rows.set("assessments/assessment", assessment);
    mocks.rows.set(`earningPackages/${studio}`, {
      listingPackages: [{ id: "listing", resourceType: "assessment", status: "active", costCredits: 5 }],
      promotionPackages: [{ id: "promotion", resourceType: "assessment", status: "active", costCredits: 5, durationValue: 1, durationUnit: "weeks" }],
    });

    await updateAssessment({
      ...assessment, publicationState: "pending_publication_review",
      listingStatus: "requested", listingPackageId: "listing",
      promotionStatus: "requested", promotionPackageId: "promotion",
    }, admin);
    const operation = { resourceType: "assessment", resourceId: "assessment", decision: "approve" };
    await manageResourcePlacement({ ...operation, mode: "listing" }, admin);
    await manageResourcePlacement({ ...operation, mode: "promotion" }, admin);
    await manageResourcePlacement({ ...operation, mode: "listing" }, admin);
    await manageResourcePlacement({ ...operation, mode: "promotion" }, admin);
    expect(mocks.rows.get("assessments/assessment")).toMatchObject({
      status: "published", publicationState: "published", listingStatus: "approved", listingPackageId: "listing",
      promoted: true, promotionStatus: "promoted", promotionPackageId: "promotion",
      promotionCharge: { creditsDeducted: 0 },
    });
    expect([...mocks.rows.keys()].filter((path) => path.startsWith("walletTransactions/"))).toHaveLength(0);
  });

  it("charges a pending listing at the current configured package price", async () => {
    const args = { ...placementFixture(), mode: "listing", decision: "approve" };
    mocks.rows.set(`earningPackages/${studio}`, {
      listingPackages: [{ id: "listing", tenantId: studio, resourceType: "program", status: "active", name: "Listing", costCredits: 3 }],
    });

    await manageResourcePlacement(args, caller("admin", "superadmin"));
    expect(mocks.rows.get(`wallets/${studio}::professional`)?.availableCoins).toBe(27);
    expect([...mocks.rows.values()].find((row) => row.source === "listing")).toMatchObject({ transactionType: "debit", coins: 3 });
  });

  it("charges the creator once from trusted package pricing and refunds the verified debit once", async () => {
    const args = placementFixture();
    await manageResourcePlacement(args, caller());
    await manageResourcePlacement(args, caller());
    expect(mocks.rows.get(`wallets/${studio}::professional`)?.availableCoins).toBe(22);
    await manageResourcePlacement({ ...args, decision: "deny" }, caller("admin", "superadmin"));
    expect(mocks.rows.get(`wallets/${studio}::professional`)?.availableCoins).toBe(30);
    await expect(manageResourcePlacement({ ...args, decision: "deny" }, caller("admin", "superadmin")))
      .rejects.toMatchObject({ code: "failed-precondition" });
    const refund = [...mocks.rows.values()].find((row) => row.source === "promotion" && row.transactionType === "credit");
    expect(refund?.linkedTransactionId).toBeTruthy();
  });
  it("does not allow requesters to approve, or admins to refund forged paid markers", async () => {
    const args = placementFixture();
    await expect(manageResourcePlacement({ ...args, decision: "approve" }, caller())).rejects.toMatchObject({ code: "permission-denied" });
    mocks.rows.set("programs/program", {
      ...mocks.rows.get("programs/program"), promotionCharge: { creditsDeducted: 500, userId: "professional" }, promotionChargeTxId: "forged",
    });
    await expect(manageResourcePlacement({ ...args, decision: "deny" }, caller("admin", "superadmin")))
      .rejects.toMatchObject({ code: "failed-precondition" });
    expect(mocks.writes).toHaveLength(0);
  });
  it("rejects cross-tenant packages and atomically rolls back insufficient listing charges", async () => {
    const args = placementFixture();
    mocks.rows.set("promotionPackages/promotion", { ...mocks.rows.get("promotionPackages/promotion"), tenantId: "other" });
    await expect(manageResourcePlacement(args, caller())).rejects.toMatchObject({ code: "failed-precondition" });
    mocks.rows.set(`wallets/${studio}::professional`, wallet("professional", 2));
    await expect(manageResourcePlacement({ ...args, mode: "listing", decision: "approve" }, caller("admin", "superadmin")))
      .rejects.toMatchObject({ code: "failed-precondition" });
    expect(mocks.rows.get("programs/program")?.listingStatus).toBe("requested");
    expect(mocks.writes).toHaveLength(0);
  });
  it("publishes and charges a listing exactly once", async () => {
    const args = { ...placementFixture(), mode: "listing", decision: "approve" };
    await manageResourcePlacement(args, caller("admin", "superadmin"));
    await manageResourcePlacement(args, caller("admin", "superadmin"));
    expect(mocks.rows.get("programs/program")).toMatchObject({ status: "published", listingStatus: "approved" });
    expect(mocks.rows.get(`wallets/${studio}::professional`)?.availableCoins).toBe(22);
  });
});

describe("trusted Bot Hero requests", () => {
  it("derives professional identity, avatar and package cost server-side, with retry protection", async () => {
    const args = botFixture();
    const result = await submitMemberBotHero(args, caller("independent")) as { requestId: string };
    await submitMemberBotHero(args, caller("independent"));
    expect(mocks.rows.get(`wallets/${studio}::independent`)?.availableCoins).toBe(21);
    expect(mocks.rows.get(`botHeroRequests/${result.requestId}`)).toMatchObject({
      credits: 9, professionalName: "Trusted professional", professionalAvatar: "https://example.invalid/avatar.png",
    });
    expect([...mocks.rows.values()].find((row) => row.source === "bot-hero")).toMatchObject({ transactionType: "debit", coins: 9 });
    await expect(submitMemberBotHero(args, caller("company"))).rejects.toMatchObject({ code: "permission-denied" });
  });
  it("refunds only pending saved requests and cannot refund twice", async () => {
    const result = await submitMemberBotHero(botFixture(), caller("independent")) as { requestId: string };
    await decideMemberBotHero({ requestId: result.requestId, decision: "deny" }, caller("admin", "superadmin"));
    expect(mocks.rows.get(`wallets/${studio}::independent`)?.availableCoins).toBe(30);
    await expect(decideMemberBotHero({ requestId: result.requestId, decision: "deny" }, caller("admin", "superadmin")))
      .rejects.toMatchObject({ code: "failed-precondition" });
  });
  it("rejects overlapping approval without changing pending request or studio schedule", async () => {
    const result = await submitMemberBotHero(botFixture(), caller("independent")) as { requestId: string };
    mocks.rows.set("botHeroRequests/existing", {
      tenantId: studio, status: "approved", approvedStartDate: "2026-03-01", approvedEndDate: "2026-03-08",
    });
    await expect(decideMemberBotHero({ requestId: result.requestId, decision: "approve", startDate: "2026-03-08" }, caller("admin", "superadmin")))
      .rejects.toMatchObject({ code: "failed-precondition" });
    expect(mocks.rows.get(`botHeroRequests/${result.requestId}`)?.status).toBe("pending");
    expect(mocks.rows.get(`tenants/${studio}`)?.botHeroScheduleUpdatedAt).toBeUndefined();
    await decideMemberBotHero({ requestId: result.requestId, decision: "approve", startDate: "2026-03-09" }, caller("admin", "superadmin"));
    expect(mocks.rows.get(`botHeroRequests/${result.requestId}`)?.approvedEndDate).toBe("2026-03-16");
  });
});

describe("atomic development plan creation", () => {
  function fixture(freePlans: number) {
    mocks.rows.set(`tenants/${studio}`, { developmentConfig: { enabled: true, freePlans, costPerPlanCredits: 6 } });
    mocks.rows.set("users/subject", { fullName: "Subject" });
    mocks.rows.set(`wallets/${studio}::professional`, wallet("professional", 30));
    mocks.rows.set(`developmentPlans/${studio}__subject`, {
      tenantId: studio, subjectUserId: "subject", plans: [], planIds: [],
      objectives: [{ categoryId: "category", categoryName: "Category", subCategoryId: "sub", subCategoryName: "Sub", targetLevel: 3 }],
    });
    const priorMembership = mocks.membership.getMockImplementation()!;
    mocks.membership.mockImplementation(async (id: string, tenantId: string) => id === "subject" && tenantId === studio
      ? { ...activeMember("individual"), associatedProfessionalId: "professional" } : priorMembership(id, tenantId));
    return {
      tenantId: studio, subjectUserId: "subject", planId: operationId, planName: "Plan", priority: "medium",
      startDate: "2026-04-01", endDate: "2026-04-30", credits: 0,
    };
  }
  it("computes quotas and fees from saved plans and config, and creates a charged plan atomically once", async () => {
    const args = fixture(1);
    await createMemberDevelopmentPlan(args, caller());
    expect(mocks.rows.get(`wallets/${studio}::professional`)?.availableCoins).toBe(30);
    const second = { ...args, planId: "second-operation-123456789" };
    await createMemberDevelopmentPlan(second, caller());
    await createMemberDevelopmentPlan(second, caller());
    expect(mocks.rows.get(`wallets/${studio}::professional`)?.availableCoins).toBe(24);
    expect(mocks.rows.get(`developmentPlans/${studio}__subject`)?.plans).toHaveLength(2);
  });
  it("does not debit or persist a plan if price cannot be paid or subject is unrelated", async () => {
    const args = fixture(0);
    mocks.rows.set(`wallets/${studio}::professional`, wallet("professional", 1));
    await expect(createMemberDevelopmentPlan(args, caller())).rejects.toMatchObject({ code: "failed-precondition" });
    await expect(createMemberDevelopmentPlan(args, caller("independent"))).rejects.toMatchObject({ code: "permission-denied" });
    expect(mocks.rows.get(`developmentPlans/${studio}__subject`)?.plans).toHaveLength(0);
    expect(mocks.writes).toHaveLength(0);
  });
});
describe("server reward and plan mutation integrity", () => {
  it("grants a completed shared profile once per studio using that studio's membership role", async () => {
    const profile = {
      userType: "individual", tenantId: "coaching-studio", status: "inactive", profileCompletionPercent: 0,
      fullName: "Company owner", companyName: "Company", city: "Pune", phoneE164: "+919999999999", email: "company@example.invalid",
      addressLine1: "Address", state: "State", country: "India", postalCode: "123456", companyLegalName: "Company Limited",
      companyDescription: "Description", industry: "Services", employeeCountRange: "1-10", primaryContactName: "Owner",
      websiteUrl: "https://example.invalid",
    };
    mocks.rows.set("users/company", profile);
    await issueProfileCompletionReward({ tenantId: studio, userId: "company" }, caller("company"));
    await issueProfileCompletionReward({ tenantId: studio, userId: "company" }, caller("company"));
    expect(mocks.rows.get(`wallets/${studio}::company`)?.availableCoins).toBe(5);
    expect([...mocks.rows.values()].filter((row) => row.userId === "company" && row.source === "profile-completion")).toHaveLength(1);
    const priorMembership = mocks.membership.getMockImplementation()!;
    mocks.membership.mockImplementation(async (id: string, tenantId: string) => tenantId === "recruitment-studio" && id === "company"
      ? activeMember("company") : priorMembership(id, tenantId));
    mocks.rows.set("tenants/recruitment-studio", {});
    await issueProfileCompletionReward({ tenantId: "recruitment-studio", userId: "company" }, caller("company"));
    expect(mocks.rows.get("wallets/recruitment-studio::company")?.availableCoins).toBe(5);
    expect(mocks.rows.get(`wallets/${studio}::company`)?.availableCoins).toBe(5);
    mocks.rows.set("users/company", { ...profile, profileCompletionPercent: 100, companyDescription: "" });
    await expect(issueProfileCompletionReward({ tenantId: studio, userId: "company" }, caller("company")))
      .resolves.toMatchObject({ status: "skipped", reason: "profile-not-complete" });
  });
  it("does not allow objectives or item edits to insert plans or change charged plan identity", async () => {
    mocks.rows.set("users/subject", { fullName: "Subject" });
    const priorMembership = mocks.membership.getMockImplementation()!;
    mocks.membership.mockImplementation(async (id: string, tenantId: string) => id === "subject" && tenantId === studio
      ? { ...activeMember("individual"), associatedProfessionalId: "professional" } : priorMembership(id, tenantId));
    const objectives = [{ categoryId: "category", categoryName: "Category", subCategoryId: "sub", subCategoryName: "Sub", targetLevel: 3 }];
    const aggregateId = `${studio}__subject`;
    await updateMemberDevelopmentPlan({ tenantId: studio, subjectUserId: "subject", action: "objectives", objectives, plans: [{ id: "forged" }] }, caller());
    expect(mocks.rows.get(`developmentPlans/${aggregateId}`)?.plans).toEqual([]);
    await expect(updateMemberDevelopmentPlan({ aggregateId, action: "items", planId: "forged", items: [] }, caller()))
      .rejects.toMatchObject({ code: "not-found" });
    mocks.rows.set(`developmentPlans/${aggregateId}`, {
      ...mocks.rows.get(`developmentPlans/${aggregateId}`), plans: [{ id: "saved-plan", coinsDeducted: 6, items: [] }], planIds: ["saved-plan"],
    });
    await updateMemberDevelopmentPlan({ aggregateId, action: "items", planId: "saved-plan", items: [], plans: [{ id: "forged" }] }, caller());
    expect(mocks.rows.get(`developmentPlans/${aggregateId}`)?.plans).toMatchObject([{ id: "saved-plan", coinsDeducted: 6 }]);
    await expect(updateMemberDevelopmentPlan({ aggregateId, action: "items", planId: "saved-plan", items: [] }, caller("independent")))
      .rejects.toMatchObject({ code: "permission-denied" });
  });
  it("loads assignment completion from its saved studio record instead of client status", async () => {
    const aggregateId = `${studio}__professional`;
    mocks.membership.mockResolvedValue(activeMember("individual"));
    mocks.rows.set(`developmentPlans/${aggregateId}`, {
      tenantId: studio, subjectUserId: "professional", plans: [{ id: "plan", items: [{ id: "item", activityId: "program", activityType: "program", assignmentId: "assignment" }] }],
    });
    mocks.rows.set("assignments/assignment", { tenantId: studio, assigneeId: "professional", activityId: "program", activityType: "program", status: "assigned" });
    await updateMemberDevelopmentPlan({ aggregateId, action: "sync", assignmentId: "assignment", assignmentStatus: "completed" }, caller());
    expect(mocks.rows.get(`developmentPlans/${aggregateId}`)?.plans).toMatchObject([{ status: "active", items: [{ assignmentStatus: "assigned" }] }]);
  });
});

describe("wallet balance operations", () => {
  it("rejects manual self-minting and invalid admin amounts", async () => {
    await expect(allocateMemberCoins({ tenantId: studio, userId: "professional", coinsToAssign: 500 }, caller()))
      .rejects.toMatchObject({ code: "permission-denied" });
    await expect(allocateMemberCoins({ tenantId: studio, userId: "professional", coinsToAssign: Number.NaN }, caller("admin", "superadmin")))
      .rejects.toMatchObject({ code: "invalid-argument" });
    expect(mocks.writes).toHaveLength(0);
  });

  it("makes repeated admin allocation operations idempotent", async () => {
    const args = { tenantId: studio, userId: "professional", coinsToAssign: 5, operationId };
    const admin = caller("admin", "superadmin");
    await allocateMemberCoins(args, admin);
    await allocateMemberCoins(args, admin);
    expect(mocks.rows.get(`wallets/${studio}::professional`)?.availableCoins).toBe(5);
    expect(mocks.writes.filter((write) => write.path.startsWith("walletTransactions/"))).toHaveLength(1);
    await expect(allocateMemberCoins({ ...args, coinsToAssign: 10 }, admin))
      .rejects.toMatchObject({ code: "failed-precondition" });
  });

  it("fails closed for obsolete split development charges without debiting a wallet", async () => {
    mocks.rows.set(`tenants/${studio}`, { developmentConfig: { enabled: true, costPerPlanCredits: 5 } });
    mocks.rows.set(`wallets/${studio}::professional`, wallet("professional", 20));
    const args = {
      tenantId: studio, userId: "professional", credits: 5, requestId: operationId, source: "development-plan",
    };
    await expect(debitMemberCredits(args, caller())).rejects.toThrow("atomically");
    expect(mocks.rows.get(`wallets/${studio}::professional`)?.availableCoins).toBe(20);
    expect(mocks.writes).toHaveLength(0);
  });

  it("does not accept an unrelated company or inactive target in a professional coin request", async () => {
    await expect(submitMemberCoinRequest({ tenantId: studio, companyId: "other", amount: 5 }, caller()))
      .rejects.toMatchObject({ code: "permission-denied" });
    mocks.membership.mockResolvedValue(null);
    await expect(submitMemberCoinRequest({ tenantId: studio, companyId: "company", amount: 5 }, caller()))
      .rejects.toMatchObject({ code: "permission-denied" });
  });

  it("transfers and approves a pending coin request atomically and prevents replay", async () => {
    mocks.rows.set("coinRequests/request", { tenantId: studio, companyId: "company", requesterProfessionalId: "professional", amount: 5, status: "pending" });
    mocks.rows.set(`wallets/${studio}::company`, wallet("company", 20));
    mocks.rows.set(`wallets/${studio}::professional`, wallet("professional", 1));
    const args = { tenantId: studio, requestId: "request", decision: "approved" };
    await decideMemberCoinRequest(args, caller("company"));
    expect(mocks.rows.get(`wallets/${studio}::company`)?.availableCoins).toBe(15);
    expect(mocks.rows.get(`wallets/${studio}::professional`)?.availableCoins).toBe(6);
    expect(mocks.rows.get("coinRequests/request")?.status).toBe("approved");
    expect(mocks.writes.filter((write) => write.path.startsWith("walletTransactions/"))).toHaveLength(2);
    await expect(decideMemberCoinRequest(args, caller("company"))).rejects.toMatchObject({ code: "failed-precondition" });
    expect(mocks.rows.get(`wallets/${studio}::company`)?.availableCoins).toBe(15);
  });

  it("rolls back approval when the recipient wallet does not match the studio membership", async () => {
    mocks.rows.set("coinRequests/request", { tenantId: studio, companyId: "company", requesterProfessionalId: "professional", amount: 5, status: "pending" });
    mocks.rows.set(`wallets/${studio}::company`, wallet("company", 20));
    mocks.rows.set(`wallets/${studio}::professional`, wallet("other", 0));
    await expect(decideMemberCoinRequest({ tenantId: studio, requestId: "request", decision: "approved" }, caller("company")))
      .rejects.toThrow("Wallet does not match");
    expect(mocks.rows.get("coinRequests/request")?.status).toBe("pending");
    expect(mocks.writes).toHaveLength(0);
  });

  it("derives cashout pricing and eligibility from server config and memberships", async () => {
    mocks.rows.set(`wallets/${studio}::independent`, wallet("independent", 50));
    mocks.rows.set("walletTransactions/purchased", {
      tenantId: studio, userId: "independent", walletId: `${studio}::independent`,
      transactionType: "credit", source: "purchased", coins: 50,
    });
    const result = await submitMemberCashout({ tenantId: studio, creditsRequested: 10, creditCost: 9999, operationId }, caller("independent")) as { requestId: string };
    expect(mocks.rows.get(`cashoutRequests/${result.requestId}`)).toMatchObject({
      requesterUserId: "independent", creditsRequested: 10, creditCost: 25, payoutAmountRs: 200,
    });
    expect(mocks.rows.get(`wallets/${studio}::independent`)?.availableCoins).toBe(40);
    const repeated = await submitMemberCashout({ tenantId: studio, creditsRequested: 10, operationId }, caller("independent"));
    expect(repeated).toEqual(result);
    expect(mocks.rows.get(`wallets/${studio}::independent`)?.availableCoins).toBe(40);
    await expect(submitMemberCashout({ tenantId: studio, creditsRequested: 10, operationId }, caller("professional")))
      .rejects.toMatchObject({ code: "permission-denied" });
  });

  it("does not refund a cashout against another user's debit transaction", async () => {
    mocks.rows.set(`wallets/${studio}::independent`, { ...wallet("independent", 40), utilizedCoins: 10 });
    mocks.rows.set("cashoutRequests/request", {
      tenantId: studio, requesterUserId: "independent", creditsRequested: 10,
      walletTransactionId: "debit", status: "pending",
    });
    mocks.rows.set("walletTransactions/debit", {
      walletId: `${studio}::independent`, tenantId: studio, userId: "company",
      transactionType: "debit", source: "cashout", coins: 10,
    });
    await expect(decideMemberCashout({
      tenantId: studio, requestId: "request", decision: "denied", reason: "Not approved",
    }, caller("admin", "superadmin"))).rejects.toMatchObject({ code: "failed-precondition" });
    expect(mocks.rows.get(`wallets/${studio}::independent`)?.availableCoins).toBe(40);
    expect(mocks.writes).toHaveLength(0);
  });

  it("links cashout refunds to their original debit and refuses duplicate request aliases", async () => {
    mocks.rows.set(`wallets/${studio}::independent`, { ...wallet("independent", 30), utilizedCoins: 20 });
    for (const id of ["request", "duplicate"]) mocks.rows.set(`cashoutRequests/${id}`, {
      tenantId: studio, requesterUserId: "independent", creditsRequested: 10,
      walletTransactionId: "debit", status: "pending",
    });
    mocks.rows.set("walletTransactions/debit", {
      walletId: `${studio}::independent`, tenantId: studio, userId: "independent",
      transactionType: "debit", source: "cashout", coins: 10,
    });
    await decideMemberCashout({ tenantId: studio, requestId: "request", decision: "denied", reason: "Denied" }, caller("admin", "superadmin"));
    expect(mocks.rows.get("walletTransactions/debit::refund")).toMatchObject({
      transactionType: "credit", source: "cashout", linkedTransactionId: "debit", activityId: "request", coins: 10,
    });
    await expect(decideMemberCashout({ tenantId: studio, requestId: "duplicate", decision: "denied", reason: "Denied" }, caller("admin", "superadmin")))
      .rejects.toMatchObject({ code: "failed-precondition" });
    expect(mocks.rows.get(`wallets/${studio}::independent`)?.availableCoins).toBe(40);
  });
});
