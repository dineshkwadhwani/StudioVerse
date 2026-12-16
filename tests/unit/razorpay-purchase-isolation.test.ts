import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), membership: vi.fn(), create: vi.fn(), fetch: vi.fn(), capture: vi.fn(),
  rows: new Map<string, Record<string, unknown>>(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/server", () => ({ requireAuthUser: mocks.auth }));
vi.mock("@/server/tenant-membership", () => ({ getActiveTenantMembership: mocks.membership }));
vi.mock("@/lib/db/firestore", () => ({
  doc: (_db: unknown, table: string, id: string) => ({ table, id }),
  serverTimestamp: () => "now",
}));
vi.mock("@/server/functions/wallets/treasury", () => ({ buildWalletId: (user: string, tenant: string) => `${tenant}::${user}` }));
vi.mock("@/server/db", () => {
  const key = (ref: { table: string; id: string }) => `${ref.table}/${ref.id}`;
  const getDoc = async (ref: { table: string; id: string }) => {
    const data = mocks.rows.get(key(ref));
    return { exists: () => !!data, data: () => data && { ...data } };
  };
  const setDoc = async (ref: { table: string; id: string }, value: Record<string, unknown>) => { mocks.rows.set(key(ref), value); };
  return { adminDb: {
    getDoc, setDoc,
    runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<void>) => {
      const writes: Array<() => void> = [];
      await fn({
        get: getDoc,
        set: (ref: { table: string; id: string }, value: Record<string, unknown>, options?: { merge: boolean }) => writes.push(() => mocks.rows.set(key(ref), { ...(options?.merge ? mocks.rows.get(key(ref)) : {}), ...value })),
        update: (ref: { table: string; id: string }, value: Record<string, unknown>) => writes.push(() => mocks.rows.set(key(ref), { ...mocks.rows.get(key(ref)), ...value })),
      });
      writes.forEach((write) => write());
    },
  } };
});
vi.mock("@/lib/payments/razorpay", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/payments/razorpay")>();
  return { ...actual, createRazorpayOrder: mocks.create, fetchRazorpayPayment: mocks.fetch, captureRazorpayPayment: mocks.capture };
});

import { POST as create } from "@/app/api/payments/razorpay/create-order/route";
import { POST as verify } from "@/app/api/payments/razorpay/verify/route";
import { POST as fail } from "@/app/api/payments/razorpay/fail/route";
import crypto from "node:crypto";

const tenantId = "training-studio";
const post = (body: object) => new NextRequest("http://localhost/api/payments/razorpay", { method: "POST", body: JSON.stringify(body) });
const signature = crypto.createHmac("sha256", "synthetic-secret").update("order_gateway|pay_1").digest("hex");

beforeEach(() => {
  vi.stubEnv("RAZORPAY_MODE", "test");
  vi.stubEnv("RAZORPAY_TRAINING_STUDIO_TEST_API_KEY", "synthetic-key");
  vi.stubEnv("RAZORPAY_TRAINING_STUDIO_TEST_KEY_SECRET", "synthetic-secret");
  mocks.rows.clear();
  mocks.auth.mockReset().mockResolvedValue({ id: "user-1" });
  mocks.membership.mockReset().mockResolvedValue({ userType: "professional" });
  mocks.create.mockReset().mockResolvedValue({ id: "order_gateway", amount: 12500, currency: "INR" });
  mocks.fetch.mockReset().mockResolvedValue({ id: "pay_1", order_id: "order_gateway", amount: 12500, currency: "INR", status: "captured" });
  mocks.capture.mockReset();
  mocks.rows.set("users/user-1", { fullName: "Buyer", status: "inactive" });
  mocks.rows.set(`earningPackages/${tenantId}`, { creditPackages: [{ id: "pkg", name: "Package", status: "active", credits: 25, priceInr: 125 }] });
});
afterEach(() => vi.unstubAllEnvs());

async function createOrder() {
  const response = await create(post({ tenantId, packageId: "pkg", userId: "attacker", amountPaise: 1, userType: "superadmin" }));
  expect(response.status).toBe(200);
  return (await response.json()).orderId as string;
}
function verifyBody(orderId: string) {
  return { tenantId, orderId, razorpayOrderId: "order_gateway", razorpayPaymentId: "pay_1", razorpaySignature: signature, expectedAmountPaise: 1 };
}

describe("Razorpay purchase boundaries", () => {
  it("rejects unauthenticated callers and missing memberships before gateway access", async () => {
    mocks.auth.mockResolvedValueOnce(null);
    expect((await create(post({ tenantId, packageId: "pkg" }))).status).toBe(401);
    mocks.membership.mockResolvedValueOnce(null);
    expect((await create(post({ tenantId, packageId: "pkg" }))).status).toBe(403);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("uses studio package and membership, and atomically credits once despite a status reset", async () => {
    const orderId = await createOrder();
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ tenantId, amountPaise: 12500 }));
    expect(mocks.rows.get(`coinOrders/${orderId}`)).toMatchObject({ userId: "user-1", userType: "professional", credits: 25 });
    expect((await verify(post(verifyBody(orderId)))).status).toBe(200);
    expect(mocks.rows.get(`wallets/${tenantId}::user-1`)).toMatchObject({ availableCoins: 25, tenantId });
    expect(mocks.rows.get(`walletTransactions/purchase::${orderId}`)).toMatchObject({ coins: 25, tenantId, userId: "user-1" });
    mocks.rows.get(`coinOrders/${orderId}`)!.status = "pending";
    expect((await verify(post(verifyBody(orderId)))).status).toBe(409);
    expect(mocks.rows.get(`wallets/${tenantId}::user-1`)?.availableCoins).toBe(25);
  });

  it("returns success for an authenticated matching completed retry without another credit", async () => {
    const id = await createOrder();
    const body = verifyBody(id);
    expect((await verify(post(body))).status).toBe(200);
    expect((await verify(post(body))).status).toBe(200);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.rows.get(`wallets/${tenantId}::user-1`)?.availableCoins).toBe(25);

    expect((await verify(post({ ...body, razorpaySignature: "invalid" }))).status).toBe(400);
    const otherSignature = crypto.createHmac("sha256", "synthetic-secret").update("order_gateway|pay_other").digest("hex");
    expect((await verify(post({ ...body, razorpayPaymentId: "pay_other", razorpaySignature: otherSignature }))).status).toBe(409);
    mocks.auth.mockResolvedValueOnce({ id: "other-user" });
    expect((await verify(post(body))).status).toBe(404);
    mocks.membership.mockResolvedValueOnce(null);
    expect((await verify(post(body))).status).toBe(403);
  });

  it("does not trust a forged completed status or completion receipt", async () => {
    const id = await createOrder();
    const order = mocks.rows.get(`coinOrders/${id}`)!;
    order.status = "completed";
    order.razorpayPaymentId = "pay_1";
    expect((await verify(post(verifyBody(id)))).status).toBe(409);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("accepts a concurrent completion discovered inside the transaction", async () => {
    const id = await createOrder();
    const body = verifyBody(id);
    mocks.fetch.mockImplementationOnce(async () => {
      expect((await verify(post(body))).status).toBe(200);
      return { id: "pay_1", order_id: "order_gateway", amount: 12500, currency: "INR", status: "captured" };
    });
    expect((await verify(post(body))).status).toBe(200);
    expect(mocks.rows.get(`wallets/${tenantId}::user-1`)?.availableCoins).toBe(25);
  });

  it("logs unexpected failures without leaking their details", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mocks.create.mockRejectedValueOnce(new Error("synthetic secret payment details"));
      const response = await create(post({ tenantId, packageId: "pkg" }));
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: "Unable to process payment." });
      expect(log).toHaveBeenCalledWith("[payments] Unexpected handler failure", {
        operation: "create-order", errorType: "Error",
      });
      expect(JSON.stringify(log.mock.calls)).not.toContain("synthetic secret");
    } finally {
      log.mockRestore();
    }
  });

  it("rejects foreign owners, studios and tampered persisted order values", async () => {
    const id = await createOrder();
    mocks.auth.mockResolvedValueOnce({ id: "other-user" });
    expect((await verify(post(verifyBody(id)))).status).toBe(404);
    expect((await fail(post({ tenantId: "coaching-studio", orderId: id }))).status).toBe(404);
    mocks.rows.get(`coinOrders/${id}`)!.credits = 99999;
    expect((await verify(post(verifyBody(id)))).status).toBe(409);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("rechecks membership before verification and cancellation", async () => {
    const id = await createOrder();
    mocks.membership.mockResolvedValue(null);
    expect((await verify(post(verifyBody(id)))).status).toBe(403);
    expect((await fail(post({ tenantId, orderId: id }))).status).toBe(403);
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.rows.get(`coinOrders/${id}`)?.status).toBe("pending");
  });

  it("checks payment amount and order before any capture", async () => {
    const id = await createOrder();
    mocks.fetch.mockResolvedValueOnce({ id: "pay_1", order_id: "other", amount: 1, currency: "INR", status: "authorized" });
    expect((await verify(post(verifyBody(id)))).status).toBe(400);
    expect(mocks.capture).not.toHaveBeenCalled();
  });

  it("verifies signatures and captures only the server-priced payment", async () => {
    const id = await createOrder();
    expect((await verify(post({ ...verifyBody(id), razorpaySignature: "invalid" }))).status).toBe(400);
    expect(mocks.fetch).not.toHaveBeenCalled();
    mocks.fetch.mockResolvedValueOnce({ id: "pay_1", order_id: "order_gateway", amount: 12500, currency: "INR", status: "authorized" });
    mocks.capture.mockResolvedValueOnce({ id: "pay_1", order_id: "order_gateway", amount: 12500, currency: "INR", status: "captured" });
    expect((await verify(post(verifyBody(id)))).status).toBe(200);
    expect(mocks.capture).toHaveBeenCalledWith("pay_1", 12500, tenantId);
  });

  it("does not accept an inactive or foreign legacy package", async () => {
    mocks.rows.set(`earningPackages/${tenantId}`, { creditPackages: [{ id: "pkg", status: "inactive" }] });
    expect((await create(post({ tenantId, packageId: "pkg" }))).status).toBe(404);
    mocks.rows.delete(`earningPackages/${tenantId}`);
    mocks.rows.set("coinPackages/pkg", { tenantId: "coaching-studio", name: "Other", status: "active", credits: 25, priceInr: 125 });
    expect((await create(post({ tenantId, packageId: "pkg" }))).status).toBe(404);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("can verify a genuinely captured payment after cancellation; local emulation cannot credit", async () => {
    const id = await createOrder();
    expect((await fail(post({ tenantId, orderId: id }))).status).toBe(200);
    expect((await verify(post(verifyBody(id)))).status).toBe(200);
    vi.stubEnv("RAZORPAY_MODE", "local");
    expect((await create(post({ tenantId, packageId: "pkg" }))).status).toBe(503);
  });
});
