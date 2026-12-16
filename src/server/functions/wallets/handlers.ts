import "server-only";
import { adminDb } from "@/server/db";
import { collection, doc, query, serverTimestamp, where } from "@/lib/db/firestore";
import { FnError, str, type FnCaller, type FnHandler } from "@/server/functions/types";
import {
  buildTenantTreasuryWalletId,
  getTenantOpeningCoins,
  grantFromTreasury,
  resolveEarningsRecipientForUser,
  resolveWalletInTransaction,
  TREASURY_OWNER_USER_ID,
  WALLET_TX_SOURCE,
  type EarningsRecipient,
} from "./treasury";

const PROFILE_COMPLETION_REWARD_COINS = 5;
const WALLET_USER_TYPES = new Set(["company", "professional", "individual"]);

function assertSelfOrSuperadmin(caller: FnCaller, targetUserId: string, action: string): void {
  if (caller.uid === targetUserId) return;
  if (caller.profile?.userType !== "superadmin" || caller.profile.status !== "active") {
    throw new FnError("permission-denied", `Only the user or an active superadmin can issue ${action}.`);
  }
}

async function loadTarget(data: Record<string, unknown>, caller: FnCaller, action: string) {
  const userId = str(data.userId);
  const tenantId = str(data.tenantId);
  if (!userId || !tenantId) throw new FnError("invalid-argument", "userId and tenantId are required.");
  assertSelfOrSuperadmin(caller, userId, action);

  const [userSnap, tenantSnap] = await Promise.all([
    adminDb.getDoc(doc({}, "users", userId)),
    adminDb.getDoc(doc({}, "tenants", tenantId)),
  ]);
  if (!userSnap.exists()) throw new FnError("not-found", "User profile not found.");
  const user = userSnap.data() ?? {};
  const userType = str(user.userType);
  const eligible = WALLET_USER_TYPES.has(userType);
  if (eligible && str(user.tenantId) !== tenantId) {
    throw new FnError("failed-precondition", "User does not belong to the requested tenant.");
  }
  return {
    userId,
    tenantId,
    user,
    userType,
    eligible,
    tenant: tenantSnap.data() ?? {},
    userName: str(user.fullName ?? user.name) || "User",
  };
}

export const issueRegistrationBonus: FnHandler = async (data, caller) => {
  const t = await loadTarget(data, caller, "registration bonus");
  if (!t.eligible) return { status: "skipped", reason: "wallet-ineligible-user-type" };

  const coins = Math.max(0, Math.floor(Number(t.tenant.walletConfig?.registrationFreeCoins ?? 10)));
  if (coins <= 0) return { status: "skipped", reason: "no-registration-bonus" };
  const openingCoins = getTenantOpeningCoins(t.tenant);

  return adminDb.runTransaction({}, async (tx) => {
    const wallet = await resolveWalletInTransaction(tx, t.userId, t.tenantId);
    const prior = await adminDb.getDocs(
      query(collection({}, "walletTransactions"), where("walletId", "==", wallet.id)),
    );
    const already = prior.docs.some((row) => {
      const tx = row.data();
      return tx.source === WALLET_TX_SOURCE.REGISTRATION && tx.reason === "Registration bonus";
    });
    if (already) return { status: "already-credited" as const };

    await grantFromTreasury(tx, {
      tenantId: t.tenantId,
      openingCoins,
      actorId: caller.uid,
      wallet,
      recipient: { walletUserId: t.userId, walletUserType: t.userType as EarningsRecipient["walletUserType"], walletUserName: t.userName },
      coins,
      source: WALLET_TX_SOURCE.REGISTRATION,
      topupReason: "Treasury auto top-up on registration bonus",
      userReason: "Registration bonus",
      treasuryReason: `Registration bonus issued to ${t.userName}`,
      treasuryExtra: { beneficiaryUserId: t.userId },
    });
    return { status: "credited" as const };
  });
};

export const issueProfileCompletionReward: FnHandler = async (data, caller) => {
  const t = await loadTarget(data, caller, "profile completion reward");
  if (!t.eligible) return { status: "skipped", reason: "wallet-ineligible-user-type", rewardCoins: 0 };

  const percent = Number(t.user.profileCompletionPercent ?? 0);
  if (!Number.isFinite(percent) || percent < 100) {
    return { status: "skipped", reason: "profile-not-complete", rewardCoins: 0 };
  }
  const openingCoins = getTenantOpeningCoins(t.tenant);

  return adminDb.runTransaction({}, async (tx) => {
    const wallet = await resolveWalletInTransaction(tx, t.userId, t.tenantId);
    const prior = await adminDb.getDocs(
      query(collection({}, "walletTransactions"), where("walletId", "==", wallet.id)),
    );
    if (prior.docs.some((row) => row.data().source === WALLET_TX_SOURCE.PROFILE_COMPLETION)) {
      return { status: "already-credited" as const, rewardCoins: 0 };
    }

    await grantFromTreasury(tx, {
      tenantId: t.tenantId,
      openingCoins,
      actorId: caller.uid,
      wallet,
      recipient: { walletUserId: t.userId, walletUserType: t.userType as EarningsRecipient["walletUserType"], walletUserName: t.userName },
      coins: PROFILE_COMPLETION_REWARD_COINS,
      source: WALLET_TX_SOURCE.PROFILE_COMPLETION,
      topupReason: "Treasury auto top-up on profile completion reward",
      userReason: "Profile completion reward",
      treasuryReason: `Profile completion reward issued to ${t.userName}`,
      treasuryExtra: { beneficiaryUserId: t.userId },
    });
    return { status: "credited" as const, rewardCoins: PROFILE_COMPLETION_REWARD_COINS };
  });
};

export const backfillTenantTreasuryWallets: FnHandler = async (data, caller) => {
  if (caller.profile?.userType !== "superadmin" || caller.profile.status !== "active") {
    throw new FnError("permission-denied", "Only active superadmins can run treasury backfill.");
  }
  const targetTenantId = str(data.tenantId);
  const tenants = await adminDb.getDocs(
    targetTenantId
      ? query(collection({}, "tenants"), where("tenantId", "==", targetTenantId))
      : collection({}, "tenants"),
  );

  let created = 0;
  let skipped = 0;
  for (const tenantDoc of tenants.docs) {
    const tenantData = tenantDoc.data();
    const tenantId = str(tenantData.tenantId ?? tenantDoc.id);
    if (!tenantId) {
      skipped += 1;
      continue;
    }
    const treasuryId = buildTenantTreasuryWalletId(tenantId);
    const treasuryRef = doc({}, "wallets", treasuryId);

    await adminDb.runTransaction({}, async (tx) => {
      if ((await tx.get(treasuryRef)).exists()) {
        skipped += 1;
        return;
      }
      const opening = getTenantOpeningCoins(tenantData);
      tx.set(treasuryRef, {
        userId: TREASURY_OWNER_USER_ID,
        tenantId,
        userType: "superadmin",
        userName: "Tenant Treasury",
        totalIssuedCoins: opening,
        utilizedCoins: 0,
        availableCoins: opening,
        createdBy: caller.uid,
        updatedBy: caller.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (opening > 0) {
        tx.set(doc({}, "walletTransactions", crypto.randomUUID()), {
          walletId: treasuryId,
          userId: TREASURY_OWNER_USER_ID,
          tenantId,
          userType: "superadmin",
          userName: "Tenant Treasury",
          transactionType: "credit",
          coins: opening,
          reason: "Tenant treasury backfill opening balance",
          source: WALLET_TX_SOURCE.MANUAL_OFFLINE_ALLOCATION,
          createdBy: caller.uid,
          createdAt: serverTimestamp(),
        });
      }
      created += 1;
    });
  }
  return { status: "ok", totalTenants: tenants.size, created, skipped };
};

const normalizePhone = (value: string): string => {
  const trimmed = value.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (trimmed.startsWith("+")) return `+${digits}`;
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length > 10 && digits.startsWith("91")) return `+${digits}`;
  return `+${digits}`;
};

export const processReferralJoinWithTreasury: FnHandler = async (data, caller) => {
  const userId = str(data.userId);
  const fullName = str(data.fullName) || "User";
  const tenantId = str(data.tenantId);
  const userType = str(data.userType);
  const email = str(data.email).toLowerCase();
  const phone = normalizePhone(str(data.phoneE164));

  if (!userId || !tenantId || !["professional", "individual", "company"].includes(userType)) {
    throw new FnError("invalid-argument", "userId, tenantId, and a valid userType are required.");
  }

  const profile = caller.profile;
  const isSelf = caller.uid === userId;
  const privileged =
    profile?.status === "active" &&
    (profile.userType === "superadmin" ||
      ((profile.userType === "company" || profile.userType === "professional") && profile.tenantId === tenantId));
  if (!isSelf && !privileged) {
    throw new FnError(
      "permission-denied",
      "Only the joining user, tenant Company/Professional, or active SuperAdmin can process referral joins.",
    );
  }

  const open = (rows: { data(): Record<string, unknown> | undefined }[]) =>
    rows.filter((row) => ["referred", "reminded"].includes(str(row.data()?.status)));

  // Match by phone first, then email; referral type is ignored since the referrer can't know it.
  let matches = open(
    (await adminDb.getDocs(query(collection({}, "referrals"), where("tenantId", "==", tenantId), where("referredPhone", "==", phone)))).docs,
  ) as Awaited<ReturnType<typeof adminDb.getDocs>>["docs"];
  if (matches.length === 0 && email) {
    matches = open(
      (await adminDb.getDocs(query(collection({}, "referrals"), where("tenantId", "==", tenantId), where("referredEmail", "==", email)))).docs,
    ) as typeof matches;
  }
  if (matches.length === 0) return { status: "no-match" };

  const millis = (row: (typeof matches)[number]) =>
    (row.data().createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
  matches.sort((a, b) => millis(a) - millis(b));

  const referral = matches[0];
  const referrerUserId = str(referral.data().referrerUserId);
  const referrerName = str(referral.data().referrerName) || "Referrer";
  if (!referrerUserId) throw new FnError("failed-precondition", "Referral has no referrer user id.");

  let recipient: EarningsRecipient;
  try {
    recipient = await resolveEarningsRecipientForUser({ tenantId, userId: referrerUserId, fallbackName: referrerName });
  } catch (error) {
    throw new FnError("failed-precondition", error instanceof Error ? error.message : "Referrer could not be resolved.");
  }

  const tenant = (await adminDb.getDoc(doc({}, "tenants", tenantId))).data() ?? {};
  const joinReward = Math.max(0, Math.floor(Number(tenant.walletConfig?.referralFreeCoins ?? 5)));
  const openingCoins = getTenantOpeningCoins(tenant);

  await adminDb.runTransaction({}, async (tx) => {
    const live = await tx.get(referral.ref);
    if (!live.exists() || str(live.data()?.status) === "joined") return;

    if (joinReward > 0) {
      const wallet = await resolveWalletInTransaction(tx, recipient.walletUserId, tenantId);
      await grantFromTreasury(tx, {
        tenantId,
        openingCoins,
        actorId: caller.uid,
        wallet,
        recipient,
        coins: joinReward,
        source: WALLET_TX_SOURCE.REFERRAL,
        topupReason: "Treasury auto top-up on referral reward",
        userReason:
          recipient.walletUserId !== referrerUserId
            ? `Referral joined reward for coach ${referrerName}`
            : "Referral joined reward",
        treasuryReason: `Referral reward issued to ${referrerName}`,
        extra: { referralId: referral.id, joinedUserId: userId, joinedUserName: fullName },
        treasuryExtra: { referralId: referral.id, joinedUserId: userId },
      });
    }

    tx.update(referral.ref, {
      status: "joined",
      joinedAt: serverTimestamp(),
      joinedUserId: userId,
      updatedAt: serverTimestamp(),
      updatedBy: caller.uid,
    });
  });

  return { status: "joined" };
};
