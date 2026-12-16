import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getDocs: vi.fn(),
  getDoc: vi.fn(),
  runTransaction: vi.fn(),
  callable: vi.fn(),
  auth: { currentUser: { uid: "user" } },
  where: vi.fn((field: string, operator: string, value: unknown) => ({ field, operator, value })),
  limit: vi.fn((value: number) => ({ limit: value })),
  walletDocResponses: [] as Array<{
    exists: () => boolean;
    id?: string;
    data?: () => Record<string, unknown>;
  }>,
}));

vi.mock("@/lib/db/firestore", () => ({
  collection: (_db: unknown, name: string) => name,
  doc: (_db: unknown, name: string, id: string) => ({ name, id }),
  query: (collection: string, ...filters: unknown[]) => ({ collection, filters }),
  where: mocks.where,
  limit: mocks.limit,
  getDocs: mocks.getDocs,
  getDoc: mocks.getDoc,
  runTransaction: mocks.runTransaction,
}));
vi.mock("@/services/firebase", () => ({ db: {}, functions: {} }));
vi.mock("@/lib/db/functions", () => ({
  httpsCallable: (_functions: unknown, name: string) => (data: unknown) => mocks.callable(name, data),
}));
vi.mock("@/lib/auth/client", () => ({ auth: mocks.auth }));
vi.mock("@/services/notification.service", () => ({}));
vi.mock("@/services/cohorts.service", () => ({}));
vi.mock("@/services/development-plans.service", () => ({}));

import { getAssignmentsForAssigneeContext, getAssignmentsForAssignerContext, getPlatformAssignmentsForAssigner } from "@/services/assignment.service";
import {
  assignCoins,
  ensureWalletExists,
  getWalletByUserAndTenant,
  getWalletForUserContext,
  listWalletTransactionsForUserContext,
  listUsersForCoinAssignment,
} from "@/services/wallet.service";

const rows = [
  { id: "coaching", data: () => ({ tenantId: "coaching-studio", walletId: "coaching::user" }) },
  { id: "training", data: () => ({ tenantId: "training-studio", walletId: "training::user" }) },
];
const membershipRows = [{
  id: "user-training",
  data: () => ({
    userId: "user",
    tenantId: "training-studio",
    userType: "individual",
    status: "active",
    associatedCompanyId: null,
    associatedProfessionalId: null,
    companyName: null,
  }),
}];
const walletRows = [{
  id: "training-studio::user",
  data: () => ({
    userId: "user",
    tenantId: "training-studio",
    userType: "individual",
    userName: "User",
    totalIssuedCoins: 20,
    utilizedCoins: 0,
    availableCoins: 20,
  }),
}];
const transactionRows = [
  { id: "coaching", data: () => ({ tenantId: "coaching-studio", userId: "user", walletId: "coaching::user" }) },
  { id: "training", data: () => ({ tenantId: "training-studio", userId: "user", walletId: "training-studio::user" }) },
];

beforeEach(() => {
  mocks.where.mockClear();
  mocks.limit.mockClear();
  mocks.walletDocResponses = [];
  mocks.getDocs.mockReset().mockImplementation(async (request: { collection: string }) => {
    if (request.collection === "tenantMemberships") return { docs: membershipRows };
    if (request.collection === "wallets") return { docs: walletRows };
    if (request.collection === "walletTransactions") return { docs: transactionRows };
    return { docs: rows };
  });
  mocks.getDoc.mockReset().mockImplementation(async (reference: { name: string; id: string }) => {
    if (reference.name === "users") {
      return { exists: () => true, id: reference.id, data: () => ({ userType: "professional", status: "active" }) };
    }
    if (reference.name === "wallets") {
      return mocks.walletDocResponses.shift() ?? { exists: () => false };
    }
    return { exists: () => false };
  });
  mocks.runTransaction.mockReset();
  mocks.callable.mockReset().mockResolvedValue({ data: { status: "exists" } });
});

describe("studio-scoped records", () => {
  it("does not accept an unscoped wallet or a scoped ID containing another studio's data", async () => {
    await expect(getWalletForUserContext(["user"], "")).rejects.toThrow("studio is required");
    mocks.walletDocResponses.push({
      exists: () => true,
      id: "training-studio::user",
      data: () => ({ userId: "user", tenantId: "coaching-studio" }),
    });
    await expect(getWalletByUserAndTenant({ userId: "user", tenantId: "training-studio" }))
      .rejects.toThrow("does not match");
  });

  it("only returns the requested studio's wallet transactions, including when none match", async () => {
    const args = { userIds: ["user"], tenantId: "training-studio" };
    expect((await listWalletTransactionsForUserContext(args)).map((row) => row.id)).toEqual(["training"]);
    expect(mocks.where).toHaveBeenCalledWith("tenantId", "==", "training-studio");
    mocks.getDocs.mockImplementation(async (request: { collection: string }) => {
      if (request.collection === "tenantMemberships") return { docs: membershipRows };
      if (request.collection === "wallets") return { docs: walletRows };
      if (request.collection === "walletTransactions") return { docs: [transactionRows[0]] };
      return { docs: rows };
    });
    expect(await listWalletTransactionsForUserContext(args)).toEqual([]);
  });

  it("initializes wallets only through the trusted callable and surfaces failures", async () => {
    const args = { userId: "user", tenantId: "training-studio", userType: "individual" as const, userName: "User" };
    await expect(ensureWalletExists(args)).resolves.toBeUndefined();
    expect(mocks.callable).toHaveBeenCalledWith("initializeMemberWallet", {
      userId: "user", tenantId: "training-studio",
    });
    expect(mocks.runTransaction).not.toHaveBeenCalled();
    mocks.callable.mockRejectedValue(new Error("wallet write failed"));
    await expect(ensureWalletExists(args)).rejects.toThrow("wallet write failed");
  });

  it("does not allow a member to mint credits through manual assignment", async () => {
    mocks.callable.mockRejectedValue(new Error("Only an active superadmin can perform this action."));
    await expect(assignCoins({
      userId: "user",
      tenantId: "training-studio",
      userType: "individual",
      userName: "User",
      coinsToAssign: 50,
      assignedBy: "user",
    })).rejects.toThrow("Only an active superadmin");
    expect(mocks.callable).toHaveBeenCalledWith("allocateMemberCoins", {
      userId: "user", tenantId: "training-studio", coinsToAssign: 50, operationId: expect.any(String),
    });
    expect(mocks.runTransaction).not.toHaveBeenCalled();
  });

  it("scopes assignments for both assignee and assigner, including when none match", async () => {
    const assignee = { tenantId: "training-studio", assigneeIds: ["user"], assigneeEmail: "user@example.invalid" };
    const assigner = { tenantId: "training-studio", assignerIds: ["user"] };
    expect((await getAssignmentsForAssigneeContext(assignee)).map((row) => row.id)).toEqual(["training"]);
    expect((await getAssignmentsForAssignerContext(assigner)).map((row) => row.id)).toEqual(["training"]);
    expect(mocks.where).toHaveBeenCalledWith("tenantId", "==", "training-studio");
    mocks.getDocs.mockResolvedValue({ docs: [rows[0]] });
    expect(await getAssignmentsForAssigneeContext(assignee)).toEqual([]);
    expect(await getAssignmentsForAssignerContext(assigner)).toEqual([]);
  });

  it("allows an active superadmin to see their own assignments across studios", async () => {
    mocks.getDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({ userType: "superadmin", status: "active" }),
    });
    expect((await getPlatformAssignmentsForAssigner()).map((row) => row.id)).toEqual(["coaching", "training"]);
    mocks.getDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({ userType: "professional", status: "active" }),
    });
    await expect(getPlatformAssignmentsForAssigner()).rejects.toThrow("active superadmin");
  });

  it("surfaces lookup failures instead of treating them as empty records", async () => {
    const error = new Error("database unavailable");
    mocks.getDocs.mockRejectedValue(error);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(listWalletTransactionsForUserContext({ userIds: ["user"], tenantId: "training-studio" })).rejects.toThrow(error);
    await expect(getAssignmentsForAssigneeContext({ assigneeIds: ["user"], tenantId: "training-studio" })).rejects.toThrow(error);
    consoleError.mockRestore();
  });

  it("uses active membership roles for admin recipients even when their original studio role is inactive", async () => {
    mocks.getDoc.mockImplementation(async (reference: { name: string; id: string }) => ({
      exists: () => true,
      data: () => reference.id === "user"
        ? { userType: "superadmin", status: "active" }
        : { fullName: "Secondary member", tenantId: "coaching-studio", userType: "professional", status: "inactive" },
    }));
    mocks.getDocs.mockResolvedValue({ docs: [
      { id: "secondary", data: () => ({ userId: "secondary", tenantId: "training-studio", userType: "individual", status: "active" }) },
      { id: "inactive", data: () => ({ userId: "inactive", tenantId: "training-studio", userType: "individual", status: "inactive" }) },
      { id: "other", data: () => ({ userId: "other", tenantId: "coaching-studio", userType: "individual", status: "active" }) },
    ] });
    expect(await listUsersForCoinAssignment({ tenantId: "training-studio", userType: "individual" })).toEqual([{
      id: "secondary", name: "Secondary member", userType: "individual", status: "active", tenantId: "training-studio",
    }]);
    expect(mocks.getDocs).toHaveBeenCalledWith(expect.objectContaining({ collection: "tenantMemberships" }));
    mocks.getDoc.mockResolvedValue({ exists: () => true, data: () => ({ userType: "professional", status: "active" }) });
    await expect(listUsersForCoinAssignment({ tenantId: "training-studio", userType: "individual" })).rejects.toThrow("active superadmin");
  });
});
