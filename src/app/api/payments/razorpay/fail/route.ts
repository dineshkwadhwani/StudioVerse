import { NextRequest } from "next/server";
import { adminDb, assertOrder, doc, nextOrderVersion, purchaseCaller, PurchaseError, responseError, text } from "@/lib/payments/purchase";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const tenantId = text(body.tenantId);
    const orderId = text(body.orderId);
    const { user } = await purchaseCaller(request, tenantId);
    if (!orderId) throw new PurchaseError("Order is required.", 400);
    const ref = doc({}, "coinOrders", orderId);
    await adminDb.runTransaction({}, async (tx) => {
      const snap = await tx.get(ref);
      assertOrder(orderId, snap.data(), user.id, tenantId);
      if (snap.data()?.status !== "pending") throw new PurchaseError("Order already processed.", 409);
      tx.update(ref, { status: "failed", updatedAt: nextOrderVersion(snap.data()?.updatedAt) });
    });
    return Response.json({ ok: true });
  } catch (error) {
    return responseError(error, "fail");
  }
}
