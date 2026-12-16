import { NextRequest } from "next/server";
import { captureRazorpayPayment, fetchRazorpayPayment, isLocalMode, verifyRazorpaySignature } from "@/lib/payments/razorpay";
import { adminDb, assertOrder, completionSignature, doc, isCompletedPayment, nextOrderVersion, purchaseCaller, PurchaseError, responseError, serverTimestamp, text } from "@/lib/payments/purchase";
import { buildWalletId } from "@/server/functions/wallets/treasury";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const tenantId = text(body.tenantId);
    const orderId = text(body.orderId);
    const razorpayOrderId = text(body.razorpayOrderId);
    const razorpayPaymentId = text(body.razorpayPaymentId);
    const razorpaySignature = text(body.razorpaySignature);
    const { user, membership } = await purchaseCaller(request, tenantId);
    if (!orderId || !razorpayOrderId || !razorpayPaymentId || !razorpaySignature) throw new PurchaseError("Missing payment verification fields.", 400);
    if (isLocalMode()) throw new PurchaseError("Payment verification is unavailable.", 503);
    const orderRef = doc({}, "coinOrders", orderId);
    const snap = await adminDb.getDoc(orderRef);
    const order = assertOrder(orderId, snap.data(), user.id, tenantId);
    if (order.razorpayOrderId !== razorpayOrderId) throw new PurchaseError("Order is not payable.", 409);
    if (!verifyRazorpaySignature({ tenantId, razorpayOrderId, razorpayPaymentId, razorpaySignature })) throw new PurchaseError("Invalid payment signature.", 400);
    if (isCompletedPayment(order, snap.data(), razorpayPaymentId)) {
      return Response.json({ ok: true, paymentStatus: "captured" });
    }
    if (!["pending", "failed"].includes(String(snap.data()?.status))) throw new PurchaseError("Order is not payable.", 409);
    let payment = await fetchRazorpayPayment(razorpayPaymentId, tenantId);
    if (payment.id !== razorpayPaymentId || payment.order_id !== razorpayOrderId || payment.amount !== order.amountPaise || payment.currency !== "INR") {
      throw new PurchaseError("Payment does not match the order.", 400);
    }
    if (payment.status === "authorized") payment = await captureRazorpayPayment(razorpayPaymentId, order.amountPaise, tenantId);
    if (payment.status !== "captured" || payment.id !== razorpayPaymentId || payment.order_id !== razorpayOrderId || payment.amount !== order.amountPaise || payment.currency !== "INR") {
      throw new PurchaseError("Payment was not captured for this order.", 400);
    }
    await adminDb.runTransaction({}, async (tx) => {
      const current = await tx.get(orderRef);
      const verified = assertOrder(orderId, current.data(), user.id, tenantId);
      if (verified.razorpayOrderId !== razorpayOrderId) throw new PurchaseError("Order already processed.", 409);
      if (isCompletedPayment(verified, current.data(), razorpayPaymentId)) return;
      if (!["pending", "failed"].includes(String(current.data()?.status))) throw new PurchaseError("Order already processed.", 409);
      const marker = doc({}, "walletTransactions", `purchase::${orderId}`);
      if ((await tx.get(marker)).exists()) throw new PurchaseError("Order already processed.", 409);
      const scopedRef = doc({}, "wallets", buildWalletId(user.id, tenantId));
      const scoped = await tx.get(scopedRef);
      const legacyRef = doc({}, "wallets", user.id);
      const legacy = scoped.exists() ? null : await tx.get(legacyRef);
      const useLegacy = legacy?.exists() && legacy.data()?.tenantId === tenantId && legacy.data()?.userId === user.id;
      const walletRef = useLegacy ? legacyRef : scopedRef;
      const wallet = (useLegacy ? legacy?.data() : scoped.data()) ?? {};
      if (scoped.exists() && (wallet.tenantId !== tenantId || wallet.userId !== user.id)) throw new PurchaseError("Wallet does not match this studio.", 409);
      tx.set(walletRef, {
        tenantId, userId: user.id, userType: membership.userType, userName: verified.userName,
        availableCoins: Number(wallet.availableCoins ?? 0) + verified.credits,
        totalIssuedCoins: Number(wallet.totalIssuedCoins ?? 0) + verified.credits,
        utilizedCoins: Number(wallet.utilizedCoins ?? 0), createdBy: wallet.createdBy ?? user.id,
        updatedBy: user.id, createdAt: wallet.createdAt ?? serverTimestamp(), updatedAt: serverTimestamp(),
      }, { merge: true });
      tx.set(marker, {
        walletId: walletRef.id, tenantId, userId: user.id, userType: membership.userType,
        userName: verified.userName, transactionType: "credit", source: "purchase", reason: "Coin purchase",
        coins: verified.credits, createdBy: user.id, idempotencyKey: `purchase::${orderId}`,
        orderId, razorpayPaymentId, createdAt: serverTimestamp(),
      });
      tx.update(orderRef, {
        status: "completed", razorpayPaymentId, completionSignature: completionSignature(verified, razorpayPaymentId),
        updatedAt: nextOrderVersion(current.data()?.updatedAt),
      });
    });
    return Response.json({ ok: true, paymentStatus: "captured" });
  } catch (error) {
    return responseError(error, "verify");
  }
}
