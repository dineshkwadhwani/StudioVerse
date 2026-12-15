import {FieldValue, getFirestore} from "firebase-admin/firestore";
import {HttpsError, onCall} from "firebase-functions/v2/https";
import {
  buildTenantTreasuryWalletId,
  getTenantOpeningCoins,
  getTopupChunk,
  resolveEarningsRecipientForUser,
  TREASURY_OWNER_USER_ID,
  WALLET_TX_SOURCE,
} from "../wallets/treasury";



type TenantDoc = {
  walletConfig?: {
    referralFreeCoins?: unknown;
    superAdminOpeningCoins?: unknown;
  };
};

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function normalizePhone(value: string): string {
  const trimmed = value.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (trimmed.startsWith("+")) return `+${digits}`;
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length > 10 && digits.startsWith("91")) return `+${digits}`;
  return `+${digits}`;
}

async function resolveCallerProfile(db: FirebaseFirestore.Firestore, actorUserId: string): Promise<Record<string, unknown> | null> {
  const directSnap = await db.collection("users").doc(actorUserId).get();
  if (directSnap.exists) {
    return directSnap.data() as Record<string, unknown>;
  }

  const byUserIdSnap = await db.collection("users").where("userId", "==", actorUserId).limit(1).get();
  if (!byUserIdSnap.empty) {
    return byUserIdSnap.docs[0].data() as Record<string, unknown>;
  }

  const byUidSnap = await db.collection("users").where("uid", "==", actorUserId).limit(1).get();
  if (!byUidSnap.empty) {
    return byUidSnap.docs[0].data() as Record<string, unknown>;
  }

  return null;
}

export const processReferralJoinWithTreasury = onCall({region: "asia-south1"}, async (request) => {
  if (!request.auth?.uid) {
    throw new HttpsError("unauthenticated", "Authentication is required.");
  }

  const payload = request.data as {
    userId?: unknown;
    fullName?: unknown;
    tenantId?: unknown;
    userType?: unknown;
    email?: unknown;
    phoneE164?: unknown;
  };

  const userId = String(payload.userId ?? "").trim();
  const fullName = String(payload.fullName ?? "").trim() || "User";
  const tenantId = String(payload.tenantId ?? "").trim();
  const userType = String(payload.userType ?? "").trim();
  const email = normalizeEmail(String(payload.email ?? ""));
  const phone = normalizePhone(String(payload.phoneE164 ?? ""));

  if (!userId || !tenantId || (userType !== "professional" && userType !== "individual" && userType !== "company")) {
    throw new HttpsError("invalid-argument", "userId, tenantId, and a valid userType are required.");
  }

  const db = getFirestore();
  const actorUserId = request.auth.uid;
  const callerProfileData = await resolveCallerProfile(db, actorUserId);
  const callerUserType = String(callerProfileData?.userType ?? "").trim();
  const callerTenantId = String(callerProfileData?.tenantId ?? "").trim();
  const callerStatus = String(callerProfileData?.status ?? "active").trim();

  const isSelfJoin = actorUserId === userId;
  const isPrivilegedJoinProcessor = callerStatus === "active" && (
    callerUserType === "superadmin" ||
    ((callerUserType === "company" || callerUserType === "professional") && callerTenantId === tenantId)
  );

  if (!isSelfJoin && !isPrivilegedJoinProcessor) {
    throw new HttpsError(
      "permission-denied",
      "Only the joining user, tenant Company/Professional, or active SuperAdmin can process referral joins.",
    );
  }

  // Match by phone first, then by email. We do NOT filter by referredType because
  // the referrer cannot know in advance how the person will register (company, coach, individual).
  const byPhoneSnap = await db
    .collection("referrals")
    .where("tenantId", "==", tenantId)
    .where("referredPhone", "==", phone)
    .get();

  let matches = byPhoneSnap.docs.filter((row) => {
    const data = row.data() as Record<string, unknown>;
    const status = String(data.status ?? "");
    return status === "referred" || status === "reminded";
  });

  if (matches.length === 0 && email) {
    const byEmailSnap = await db
      .collection("referrals")
      .where("tenantId", "==", tenantId)
      .where("referredEmail", "==", email)
      .get();

    matches = byEmailSnap.docs.filter((row) => {
      const data = row.data() as Record<string, unknown>;
      const status = String(data.status ?? "");
      return status === "referred" || status === "reminded";
    });
  }

  if (matches.length === 0) {
    return {status: "no-match"};
  }

  matches.sort((a, b) => {
    const first = (a.data().createdAt as {toMillis?: () => number} | undefined)?.toMillis?.() ?? 0;
    const second = (b.data().createdAt as {toMillis?: () => number} | undefined)?.toMillis?.() ?? 0;
    return first - second;
  });

  const referralRow = matches[0];
  const referralData = referralRow.data() as Record<string, unknown>;
  const referrerUserId = String(referralData.referrerUserId ?? "");
  const referrerName = String(referralData.referrerName ?? "").trim() || "Referrer";

  if (!referrerUserId) {
    throw new HttpsError("failed-precondition", "Referral has no referrer user id.");
  }

  const rewardRecipient = await resolveEarningsRecipientForUser({
    db,
    tenantId,
    userId: referrerUserId,
    fallbackName: referrerName,
  });

  const tenantSnap = await db.collection("tenants").doc(tenantId).get();
  const tenantData = (tenantSnap.data() as TenantDoc | undefined) ?? {};
  const joinReward = Math.max(
    0,
    Math.floor(Number(tenantData.walletConfig?.referralFreeCoins ?? 5)),
  );
  const openingCoins = getTenantOpeningCoins(tenantData);
  const topupChunk = getTopupChunk(openingCoins);

  await db.runTransaction(async (tx) => {
    const liveReferralSnap = await tx.get(referralRow.ref);
    if (!liveReferralSnap.exists) {
      return;
    }

    const liveData = liveReferralSnap.data() as Record<string, unknown>;
    if (String(liveData.status ?? "") === "joined") {
      return;
    }

    const referrerScopedWalletId = `${tenantId}::${rewardRecipient.walletUserId}`;
    const referrerScopedWalletRef = db.collection("wallets").doc(referrerScopedWalletId);
    const referrerLegacyWalletRef = db.collection("wallets").doc(rewardRecipient.walletUserId);
    const [referrerScopedSnap, referrerLegacySnap] = await Promise.all([
      tx.get(referrerScopedWalletRef),
      tx.get(referrerLegacyWalletRef),
    ]);

    const referrerWalletSnap = referrerScopedSnap.exists
      ? referrerScopedSnap
      : referrerLegacySnap.exists && String((referrerLegacySnap.data() as Record<string, unknown>).tenantId ?? "") === tenantId
      ? referrerLegacySnap
      : referrerScopedSnap;

    const referrerWalletRef = referrerWalletSnap.exists ? referrerWalletSnap.ref : referrerScopedWalletRef;
    const referrerWalletId = referrerWalletSnap.exists ? referrerWalletSnap.id : referrerScopedWalletId;
    const referrerWalletData = referrerWalletSnap.exists ? (referrerWalletSnap.data() as Record<string, unknown>) : {};

    const treasuryWalletId = buildTenantTreasuryWalletId(tenantId);
    const treasuryWalletRef = db.collection("wallets").doc(treasuryWalletId);
    const treasuryWalletSnap = await tx.get(treasuryWalletRef);
    const treasuryWalletData = (treasuryWalletSnap.data() as Record<string, unknown> | undefined) ?? {
      userId: TREASURY_OWNER_USER_ID,
      tenantId,
      userType: "superadmin",
      userName: "Tenant Treasury",
      totalIssuedCoins: openingCoins,
      utilizedCoins: 0,
      availableCoins: openingCoins,
      createdBy: actorUserId,
    };

    if (joinReward > 0) {
      let treasuryAvailable = Number(treasuryWalletData.availableCoins ?? 0);
      let treasuryUtilized = Number(treasuryWalletData.utilizedCoins ?? 0);
      let treasuryIssued = Number(treasuryWalletData.totalIssuedCoins ?? 0);
      let topupCoinsAdded = 0;

      while (!Number.isFinite(treasuryAvailable) || treasuryAvailable < joinReward) {
        treasuryAvailable = Number.isFinite(treasuryAvailable) ? treasuryAvailable : 0;
        treasuryAvailable += topupChunk;
        treasuryIssued += topupChunk;
        topupCoinsAdded += topupChunk;
      }

      tx.set(
        referrerWalletRef,
        {
          userId: rewardRecipient.walletUserId,
          tenantId,
          userType: rewardRecipient.walletUserType,
          userName: rewardRecipient.walletUserName,
          totalIssuedCoins: Number(referrerWalletData.totalIssuedCoins ?? 0) + joinReward,
          utilizedCoins: Number(referrerWalletData.utilizedCoins ?? 0),
          availableCoins: Number(referrerWalletData.availableCoins ?? 0) + joinReward,
          createdBy: referrerWalletData.createdBy ?? rewardRecipient.walletUserId,
          updatedBy: userId,
          createdAt: referrerWalletData.createdAt ?? FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        {merge: true},
      );

      tx.set(
        treasuryWalletRef,
        {
          userId: TREASURY_OWNER_USER_ID,
          tenantId,
          userType: "superadmin",
          userName: "Tenant Treasury",
          totalIssuedCoins: treasuryIssued,
          availableCoins: treasuryAvailable - joinReward,
          utilizedCoins: treasuryUtilized + joinReward,
          createdBy: treasuryWalletData.createdBy ?? userId,
          createdAt: treasuryWalletData.createdAt ?? FieldValue.serverTimestamp(),
          updatedBy: userId,
          updatedAt: FieldValue.serverTimestamp(),
        },
        {merge: true},
      );

      if (topupCoinsAdded > 0) {
        const topupTxRef = db.collection("walletTransactions").doc();
        tx.set(topupTxRef, {
          walletId: treasuryWalletId,
          userId: TREASURY_OWNER_USER_ID,
          tenantId,
          userType: "superadmin",
          userName: "Tenant Treasury",
          transactionType: "credit",
          coins: topupCoinsAdded,
          reason: "Treasury auto top-up on referral reward",
          source: WALLET_TX_SOURCE.MANUAL_OFFLINE_ALLOCATION,
          createdBy: actorUserId,
          createdAt: FieldValue.serverTimestamp(),
        });
      }

      const referrerTxRef = db.collection("walletTransactions").doc();
      tx.set(referrerTxRef, {
        walletId: referrerWalletId,
        userId: rewardRecipient.walletUserId,
        tenantId,
        userType: rewardRecipient.walletUserType,
        userName: rewardRecipient.walletUserName,
        transactionType: "credit",
        coins: joinReward,
        reason: rewardRecipient.walletUserId !== referrerUserId
          ? `Referral joined reward for coach ${referrerName}`
          : "Referral joined reward",
        source: WALLET_TX_SOURCE.REFERRAL,
        referralId: referralRow.id,
        joinedUserId: userId,
        joinedUserName: fullName,
        createdBy: actorUserId,
        createdAt: FieldValue.serverTimestamp(),
      });

      const superadminTxRef = db.collection("walletTransactions").doc();
      tx.set(superadminTxRef, {
        walletId: treasuryWalletId,
        userId: TREASURY_OWNER_USER_ID,
        tenantId,
        userType: "superadmin",
        userName: "Tenant Treasury",
        transactionType: "debit",
        coins: joinReward,
        reason: `Referral reward issued to ${referrerName}`,
        source: WALLET_TX_SOURCE.REFERRAL,
        referralId: referralRow.id,
        joinedUserId: userId,
        createdBy: actorUserId,
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    tx.update(referralRow.ref, {
      status: "joined",
      joinedAt: FieldValue.serverTimestamp(),
      joinedUserId: userId,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: actorUserId,
    });
  });

  return {status: "joined"};
});
