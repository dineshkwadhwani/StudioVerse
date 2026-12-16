import { NextRequest } from "next/server";
import { createRazorpayOrder, getRazorpayPublicConfig, isLocalMode } from "@/lib/payments/razorpay";
import { adminDb, doc, orderSignature, purchaseCaller, PurchaseError, readPackage, responseError, serverTimestamp, text, type PurchaseOrder } from "@/lib/payments/purchase";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const tenantId = text(body.tenantId);
    const packageId = text(body.packageId);
    const { user, membership } = await purchaseCaller(request, tenantId);
    if (!packageId) throw new PurchaseError("Package is required.", 400);
    // The local checkout cannot prove that a payment was made.
    if (isLocalMode()) throw new PurchaseError("Payment checkout is unavailable.", 503);
    const [pkg, profile] = await Promise.all([
      readPackage(tenantId, packageId),
      adminDb.getDoc(doc({}, "users", user.id)),
    ]);
    if (!profile.exists()) throw new PurchaseError("User profile not found.", 403);
    const id = crypto.randomUUID();
    const razorpay = await createRazorpayOrder({ amountPaise: pkg.amountPaise, receipt: id, tenantId, notes: { internalOrderId: id } });
    if (!razorpay.id || razorpay.amount !== pkg.amountPaise || razorpay.currency !== "INR") throw new Error("Invalid gateway order.");
    const order: PurchaseOrder = {
      id, tenantId, userId: user.id, userName: text(profile.data()?.fullName) || "User",
      userType: membership.userType, ...pkg, razorpayOrderId: razorpay.id,
    };
    await adminDb.setDoc(doc({}, "coinOrders", id), {
      ...order, orderSignature: orderSignature(order), status: "pending", createdBy: user.id,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    return Response.json({ ok: true, orderId: id, razorpayOrderId: razorpay.id, amountPaise: pkg.amountPaise, currency: "INR", keyId: getRazorpayPublicConfig(tenantId).keyId });
  } catch (error) {
    return responseError(error, "create-order");
  }
}
