import "server-only";
import { adminDb } from "@/server/db";
import { doc, serverTimestamp } from "@/lib/db/firestore";
import { FnError, str, type FnHandler } from "@/server/functions/types";
import { getActiveTenantMembership } from "@/server/tenant-membership";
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

type UnlockLeadOutput = {
  status: "unlocked" | "already-unlocked" | "free";
  feeCoins: number;
  walletTransactionId?: string;
};

export const unlockLead: FnHandler = async (data, caller): Promise<UnlockLeadOutput> => {
  const tenantId = str(data.tenantId);
  const leadUserId = str(data.leadUserId);

  if (!tenantId || !leadUserId) {
    throw new FnError("invalid-argument", "tenantId and leadUserId are required.");
  }
  if (leadUserId === caller.uid) {
    throw new FnError("invalid-argument", "Cannot unlock your own lead.");
  }

  if (caller.profile?.tenantId !== tenantId) {
    throw new FnError("permission-denied", "Tenant mismatch.");
  }
  const actor = await resolveActor(caller.uid, tenantId);

  const [leadSnap, tenantSnap, leadMembership] = await Promise.all([
    adminDb.getDoc(doc({}, "users", leadUserId)),
    adminDb.getDoc(doc({}, "tenants", tenantId)),
    getActiveTenantMembership(leadUserId, tenantId),
  ]);
  if (!leadSnap.exists()) throw new FnError("not-found", "Lead user not found.");

  if (!leadMembership) {
    throw new FnError("failed-precondition", "Lead does not belong to this tenant.");
  }
  const leadKind = resolveLeadKindForUserType(leadMembership.userType);

  // Association rule applies when a Coach/Company is unlocking another user.
  if (actor.userType !== "individual" && isUserAssociated(leadMembership)) {
    throw new FnError("permission-denied", "This user is already associated with another coach or company.");
  }

  const cfg = readLeadConfig(tenantSnap.data());
  const feeCoins = resolveLeadFee(cfg, leadKind);
  const unlockId = buildLeadUnlockId({ tenantId, unlockerUserId: actor.uid, leadUserId });
  const unlockRef = doc({}, "leadUnlocks", unlockId);

  if (feeCoins <= 0) {
    const existing = await adminDb.getDoc(unlockRef);
    if (!existing.exists()) {
      await adminDb.setDoc(unlockRef, {
        tenantId,
        unlockerUserId: actor.uid,
        unlockerUserType: actor.userType,
        leadUserId,
        leadUserType: leadKind,
        feeCoins: 0,
        createdAt: serverTimestamp(),
      });
    }
    return { status: "free", feeCoins: 0 };
  }

  return adminDb.runTransaction({}, async (tx): Promise<UnlockLeadOutput> => {
    const existing = await tx.get(unlockRef);
    if (existing.exists()) return { status: "already-unlocked", feeCoins };

    const debit = await debitUnlockerAndCreditTreasury({
      tx,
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
      createdAt: serverTimestamp(),
    });

    return { status: "unlocked", feeCoins, walletTransactionId: debit.walletTransactionId };
  });
};
