import {FieldValue, getFirestore} from "firebase-admin/firestore";
import {HttpsError, onCall} from "firebase-functions/v2/https";
import {
  buildLeadUnlockId,
  debitUnlockerAndCreditTreasury,
  isUserAssociated,
  MESSAGING_TX_SOURCE,
  readLeadConfig,
  resolveActor,
  resolveLeadFee,
  resolveLeadKindForUserType,
} from "./helpers";

type UnlockLeadInput = {
  tenantId?: unknown;
  leadUserId?: unknown;
};

type UnlockLeadOutput = {
  status: "unlocked" | "already-unlocked" | "free";
  feeCoins: number;
  walletTransactionId?: string;
};

export const unlockLead = onCall({region: "asia-south1"}, async (request): Promise<UnlockLeadOutput> => {
  if (!request.auth?.uid) {
    throw new HttpsError("unauthenticated", "Authentication is required.");
  }

  const tenantId = String((request.data as UnlockLeadInput)?.tenantId ?? "").trim();
  const leadUserId = String((request.data as UnlockLeadInput)?.leadUserId ?? "").trim();

  if (!tenantId || !leadUserId) {
    throw new HttpsError("invalid-argument", "tenantId and leadUserId are required.");
  }
  if (leadUserId === request.auth.uid) {
    throw new HttpsError("invalid-argument", "Cannot unlock your own lead.");
  }

  const db = getFirestore();
  const actor = await resolveActor({db, uid: request.auth.uid});
  if (actor.tenantId !== tenantId) {
    throw new HttpsError("permission-denied", "Tenant mismatch.");
  }

  const [leadSnap, tenantSnap] = await Promise.all([
    db.collection("users").doc(leadUserId).get(),
    db.collection("tenants").doc(tenantId).get(),
  ]);
  if (!leadSnap.exists) throw new HttpsError("not-found", "Lead user not found.");

  const leadData = leadSnap.data() as Record<string, unknown>;
  if (String(leadData.tenantId ?? "") !== tenantId) {
    throw new HttpsError("failed-precondition", "Lead does not belong to this tenant.");
  }
  const leadUserType = String(leadData.userType ?? "");
  const leadKind = resolveLeadKindForUserType(leadUserType);

  // Association rule applies when a Coach/Company is unlocking another user
  // (this is the user-discovery use case for Coach/Company searchers).
  if (actor.userType !== "individual" && isUserAssociated(leadData)) {
    throw new HttpsError(
      "permission-denied",
      "This user is already associated with another coach or company.",
    );
  }

  const cfg = readLeadConfig(tenantSnap.data());
  const feeCoins = resolveLeadFee(cfg, leadKind);
  const unlockId = buildLeadUnlockId({tenantId, unlockerUserId: actor.uid, leadUserId});
  const unlockRef = db.collection("leadUnlocks").doc(unlockId);

  if (feeCoins <= 0) {
    const existing = await unlockRef.get();
    if (!existing.exists) {
      await unlockRef.set({
        tenantId,
        unlockerUserId: actor.uid,
        unlockerUserType: actor.userType,
        leadUserId,
        leadUserType: leadKind,
        feeCoins: 0,
        createdAt: FieldValue.serverTimestamp(),
      });
    }
    return {status: "free", feeCoins: 0};
  }

  const result = await db.runTransaction(async (tx) => {
    const existing = await tx.get(unlockRef);
    if (existing.exists) {
      return {status: "already-unlocked" as const, feeCoins};
    }

    const debit = await debitUnlockerAndCreditTreasury({
      tx,
      db,
      tenantId,
      unlockerUserId: actor.uid,
      feeCoins,
      reason: `Lead unlock fee for ${leadKind} lead`,
      source: MESSAGING_TX_SOURCE.LEAD_UNLOCK,
      beneficiaryUserId: leadUserId,
    });

    tx.set(unlockRef, {
      tenantId,
      unlockerUserId: actor.uid,
      unlockerUserType: actor.userType,
      leadUserId,
      leadUserType: leadKind,
      feeCoins,
      walletTransactionId: debit.walletTransactionId,
      createdAt: FieldValue.serverTimestamp(),
    });

    return {
      status: "unlocked" as const,
      feeCoins,
      walletTransactionId: debit.walletTransactionId,
    };
  });

  return result;
});
