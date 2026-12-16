import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/db", () => ({ adminDb: {} }));
vi.mock("@/server/tenant-membership", () => ({ getActiveTenantMembership: vi.fn() }));
vi.mock("@/lib/db/firestore", () => ({
  doc: (_db: unknown, table: string, id: string) => ({ table, id }),
  serverTimestamp: vi.fn(),
  TREASURY_OWNER_USER_ID: "9767676738",
}));

import { resolveWalletInTransaction } from "@/server/functions/wallets/treasury";

function transactionWith(rows: Record<string, Record<string, unknown>>) {
  return {
    get: vi.fn(async (ref: { id: string }) => {
      const row = rows[ref.id];
      return {
        exists: () => Boolean(row),
        data: () => row,
      };
    }),
  };
}

describe("tenant-scoped wallet selection", () => {
  it("rejects a scoped wallet whose stored owner or studio does not match its id", async () => {
    const tx = transactionWith({
      "training-studio::user-1": {
        userId: "user-2",
        tenantId: "coaching-studio",
        availableCoins: 20,
      },
    });

    await expect(resolveWalletInTransaction(
      tx as never,
      "user-1",
      "training-studio",
    )).rejects.toThrow("Wallet does not match the requested user and studio.");
  });

  it("does not reuse a legacy wallet belonging to a different studio", async () => {
    const tx = transactionWith({
      "user-1": {
        userId: "user-1",
        tenantId: "coaching-studio",
        availableCoins: 20,
      },
    });

    await expect(resolveWalletInTransaction(
      tx as never,
      "user-1",
      "training-studio",
    )).resolves.toMatchObject({
      id: "training-studio::user-1",
      exists: false,
    });
  });

  it("accepts a legacy wallet only when its stored studio matches", async () => {
    const tx = transactionWith({
      "user-1": {
        userId: "user-1",
        tenantId: "training-studio",
        availableCoins: 20,
      },
    });

    await expect(resolveWalletInTransaction(
      tx as never,
      "user-1",
      "training-studio",
    )).resolves.toMatchObject({
      id: "user-1",
      exists: true,
      data: { tenantId: "training-studio" },
    });
  });
});
