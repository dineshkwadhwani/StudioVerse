import "server-only";
import type { NextRequest } from "next/server";
import { doc, serverTimestamp } from "@/lib/db/firestore";
import { requireAuthUser } from "@/lib/auth/server";
import { adminDb } from "@/server/db";
import { getActiveTenantMembership } from "@/server/tenant-membership";
import { signPurchaseOrder, verifyPurchaseOrderSignature } from "./razorpay";

export class PurchaseError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function purchaseCaller(request: NextRequest, tenantId: string) {
  const user = await requireAuthUser(request);
  if (!user) throw new PurchaseError("Sign in required.", 401);
  if (!tenantId) throw new PurchaseError("Studio is required.", 400);
  const membership = await getActiveTenantMembership(user.id, tenantId);
  if (!membership) throw new PurchaseError("Active studio membership required.", 403);
  return { user, membership };
}

export async function readPackage(tenantId: string, packageId: string) {
  const earning = await adminDb.getDoc(doc({}, "earningPackages", tenantId));
  let pkg: Record<string, unknown> | undefined;
  if (earning.exists()) {
    const packages = earning.data()?.creditPackages;
    if (Array.isArray(packages)) {
      pkg = packages.find((item) => item && typeof item === "object" && item.id === packageId);
    }
  } else {
    const legacy = await adminDb.getDoc(doc({}, "coinPackages", packageId));
    const data = legacy.data();
    if (legacy.exists() && data?.tenantId === tenantId) pkg = data;
  }
  if (!pkg || pkg.status !== "active") throw new PurchaseError("Package not available.", 404);
  const credits = Number(pkg.credits);
  const priceInr = Number(pkg.priceInr);
  const amountPaise = Math.round(priceInr * 100);
  if (!text(pkg.name) || !Number.isSafeInteger(credits) || credits <= 0 ||
      !Number.isSafeInteger(amountPaise) || amountPaise <= 0 ||
      Math.abs(amountPaise / 100 - priceInr) > 1e-8) {
    throw new PurchaseError("Package configuration is invalid.", 400);
  }
  return { packageId, packageName: text(pkg.name), credits, priceInr, amountPaise };
}

export type PurchaseOrder = {
  id: string;
  tenantId: string;
  userId: string;
  userName: string;
  userType: string;
  packageId: string;
  packageName: string;
  credits: number;
  priceInr: number;
  amountPaise: number;
  razorpayOrderId: string;
};

function signedFields(order: PurchaseOrder): unknown[] {
  return [order.id, order.tenantId, order.userId, order.userName, order.userType,
    order.packageId, order.packageName, order.credits, order.priceInr,
    order.amountPaise, order.razorpayOrderId];
}

export function orderSignature(order: PurchaseOrder): string {
  return signPurchaseOrder(order.tenantId, signedFields(order));
}

function completionFields(order: PurchaseOrder, paymentId: string): unknown[] {
  return ["completed", ...signedFields(order), paymentId];
}

export function completionSignature(order: PurchaseOrder, paymentId: string): string {
  return signPurchaseOrder(order.tenantId, completionFields(order, paymentId));
}

export function isCompletedPayment(order: PurchaseOrder, data: Record<string, unknown> | undefined, paymentId: string): boolean {
  if (data?.status !== "completed") return false;
  if (data.razorpayPaymentId !== paymentId ||
      !verifyPurchaseOrderSignature(order.tenantId, completionFields(order, paymentId), text(data.completionSignature))) {
    throw new PurchaseError("Order already processed.", 409);
  }
  return true;
}

export function assertOrder(id: string, data: Record<string, unknown> | undefined, userId: string, tenantId: string): PurchaseOrder {
  if (!data || data.userId !== userId || data.tenantId !== tenantId) {
    throw new PurchaseError("Order not found.", 404);
  }
  const order = { ...data, id } as PurchaseOrder;
  if (!verifyPurchaseOrderSignature(tenantId, signedFields(order), text(data.orderSignature))) {
    throw new PurchaseError("Order cannot be verified.", 409);
  }
  return order;
}

export function responseError(error: unknown, operation: "create-order" | "verify" | "fail"): Response {
  if (error instanceof PurchaseError) return Response.json({ error: error.message }, { status: error.status });
  const errorType = error instanceof TypeError ? "TypeError" :
    error instanceof SyntaxError ? "SyntaxError" :
      error instanceof Error ? "Error" : "UnknownError";
  console.error("[payments] Unexpected handler failure", { operation, errorType });
  return Response.json({ error: "Unable to process payment." }, { status: 500 });
}

export function nextOrderVersion(value: unknown): Date {
  const previous = value && typeof value === "object" && "toMillis" in value && typeof value.toMillis === "function"
    ? Number(value.toMillis())
    : value instanceof Date ? value.getTime() : Date.parse(String(value ?? ""));
  return new Date(Math.max(Date.now(), Number.isFinite(previous) ? previous + 1 : 0));
}

export { adminDb, doc, serverTimestamp };
