import {FieldValue, getFirestore} from "firebase-admin/firestore";
import {HttpsError, onCall} from "firebase-functions/v2/https";
import {
  debitUnlockerAndCreditTreasury,
  MESSAGING_TX_SOURCE,
  readLeadConfig,
  resolveActor,
  resolveLeadFee,
} from "./helpers";

type UnlockMessageInput = {
  messageId?: unknown;
};

type UnlockMessageOutput = {
  status: "unlocked" | "already-unlocked" | "free";
  feeCoins: number;
  walletTransactionId?: string;
};

export const unlockMessage = onCall(
  {region: "asia-south1"},
  async (request): Promise<UnlockMessageOutput> => {
    if (!request.auth?.uid) {
      throw new HttpsError("unauthenticated", "Authentication is required.");
    }
    const messageId = String((request.data as UnlockMessageInput)?.messageId ?? "").trim();
    if (!messageId) throw new HttpsError("invalid-argument", "messageId is required.");

    const db = getFirestore();
    const actor = await resolveActor({db, uid: request.auth.uid});

    const messageRef = db.collection("messages").doc(messageId);
    const messageSnap = await messageRef.get();
    if (!messageSnap.exists) throw new HttpsError("not-found", "Message not found.");
    const message = messageSnap.data() as Record<string, unknown>;

    const tenantId = String(message.tenantId ?? "");
    if (tenantId !== actor.tenantId) {
      throw new HttpsError("permission-denied", "Tenant mismatch.");
    }
    if (String(message.receiverUserId ?? "") !== actor.uid) {
      throw new HttpsError("permission-denied", "Only the receiver can unlock this message.");
    }
    if (message.isLocked === false) {
      return {status: "already-unlocked", feeCoins: 0};
    }

    const tenantSnap = await db.collection("tenants").doc(tenantId).get();
    const cfg = readLeadConfig(tenantSnap.data());
    // Fee for Individual→Coach/Company message unlock uses individualLeadFee.
    const feeCoins = resolveLeadFee(cfg, "individual");

    if (feeCoins <= 0) {
      await messageRef.update({
        isLocked: false,
        unlockedAt: FieldValue.serverTimestamp(),
        unlockFeeCoins: 0,
      });
      return {status: "free", feeCoins: 0};
    }

    const result = await db.runTransaction(async (tx) => {
      const fresh = await tx.get(messageRef);
      const freshData = fresh.data() as Record<string, unknown> | undefined;
      if (!freshData) throw new HttpsError("not-found", "Message disappeared.");
      if (freshData.isLocked === false) {
        return {status: "already-unlocked" as const, feeCoins};
      }

      const debit = await debitUnlockerAndCreditTreasury({
        tx,
        db,
        tenantId,
        unlockerUserId: actor.uid,
        feeCoins,
        reason: "Intro message unlock fee",
        source: MESSAGING_TX_SOURCE.MESSAGE_UNLOCK,
        beneficiaryUserId: String(freshData.senderUserId ?? ""),
      });

      tx.update(messageRef, {
        isLocked: false,
        unlockedAt: FieldValue.serverTimestamp(),
        unlockFeeCoins: feeCoins,
        unlockTransactionId: debit.walletTransactionId,
      });

      return {
        status: "unlocked" as const,
        feeCoins,
        walletTransactionId: debit.walletTransactionId,
      };
    });

    return result;
  },
);
