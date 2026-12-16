import "server-only";
import { adminDb } from "@/server/db";
import { doc, serverTimestamp } from "@/lib/db/firestore";
import { FnError, str, type FnHandler } from "@/server/functions/types";
import {
  debitUnlockerAndCreditTreasury,
  MESSAGING_TX_SOURCE,
  readLeadConfig,
  resolveActor,
  resolveLeadFee,
} from "./helpers";

type UnlockMessageOutput = {
  status: "unlocked" | "already-unlocked" | "free";
  feeCoins: number;
  walletTransactionId?: string;
};

export const unlockMessage: FnHandler = async (data, caller): Promise<UnlockMessageOutput> => {
  const messageId = str(data.messageId);
  if (!messageId) throw new FnError("invalid-argument", "messageId is required.");

  const studioId = caller.profile?.tenantId;
  if (!studioId) throw new FnError("permission-denied", "A studio membership is required.");
  const actor = await resolveActor(caller.uid, studioId);

  const messageRef = doc({}, "messages", messageId);
  const messageSnap = await adminDb.getDoc(messageRef);
  if (!messageSnap.exists()) throw new FnError("not-found", "Message not found.");
  const message = messageSnap.data() as Record<string, unknown>;

  const tenantId = String(message.tenantId ?? "");
  if (tenantId !== actor.tenantId) {
    throw new FnError("permission-denied", "Tenant mismatch.");
  }
  if (String(message.receiverUserId ?? "") !== actor.uid) {
    throw new FnError("permission-denied", "Only the receiver can unlock this message.");
  }
  if (message.isLocked === false) {
    return { status: "already-unlocked", feeCoins: 0 };
  }

  const tenantSnap = await adminDb.getDoc(doc({}, "tenants", tenantId));
  const cfg = readLeadConfig(tenantSnap.data());
  // Fee for Individual→Coach/Company message unlock uses individualLeadFee.
  const feeCoins = resolveLeadFee(cfg, "individual");

  if (feeCoins <= 0) {
    await adminDb.updateDoc(messageRef, {
      isLocked: false,
      unlockedAt: serverTimestamp(),
      unlockFeeCoins: 0,
    });
    return { status: "free", feeCoins: 0 };
  }

  return adminDb.runTransaction({}, async (tx): Promise<UnlockMessageOutput> => {
    const fresh = await tx.get(messageRef);
    const freshData = fresh.data() as Record<string, unknown> | undefined;
    if (!freshData) throw new FnError("not-found", "Message disappeared.");
    if (freshData.isLocked === false) return { status: "already-unlocked", feeCoins };

    const debit = await debitUnlockerAndCreditTreasury({
      tx,
      tenantId,
      unlockerUserId: actor.uid,
      feeCoins,
      reason: "Intro message unlock fee",
      source: MESSAGING_TX_SOURCE.MESSAGE_UNLOCK,
      beneficiaryUserId: String(freshData.senderUserId ?? ""),
    });

    tx.update(messageRef, {
      isLocked: false,
      unlockedAt: serverTimestamp(),
      unlockFeeCoins: feeCoins,
      unlockTransactionId: debit.walletTransactionId,
    });

    return { status: "unlocked", feeCoins, walletTransactionId: debit.walletTransactionId };
  });
};
