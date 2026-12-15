import {FieldValue, getFirestore, QueryDocumentSnapshot} from "firebase-admin/firestore";
import {HttpsError, onCall} from "firebase-functions/v2/https";
import {
  buildTenantTreasuryWalletId,
  getTenantOpeningCoins,
  getTopupChunk,
  TREASURY_OWNER_USER_ID,
  WALLET_TX_SOURCE,
} from "./treasury";

const WALLET_ID_SEPARATOR = "::";

function buildWalletId(userId: string, tenantId: string): string {
  return `${tenantId.trim()}${WALLET_ID_SEPARATOR}${userId.trim()}`;
}

type WalletDoc = {
  userId: string;
  tenantId: string;
  userType: "superadmin" | "company" | "professional" | "individual";
  userName: string;
  totalIssuedCoins: number;
  utilizedCoins: number;
  availableCoins: number;
  createdBy: string;
  updatedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
};

type TenantDoc = {
  walletConfig?: {
    registrationFreeCoins?: unknown;
    superAdminOpeningCoins?: unknown;
  };
};

type ResolvedWallet = {
  id: string;
  ref: FirebaseFirestore.DocumentReference;
  data: WalletDoc;
};

async function resolveWalletInTransaction(args: {
  tx: FirebaseFirestore.Transaction;
  db: FirebaseFirestore.Firestore;
  userId: string;
  tenantId: string;
}): Promise<ResolvedWallet | null> {
  const scopedId = buildWalletId(args.userId, args.tenantId);
  const scopedRef = args.db.collection("wallets").doc(scopedId);
  const legacyRef = args.db.collection("wallets").doc(args.userId);

  const [scopedSnap, legacySnap] = await Promise.all([
    args.tx.get(scopedRef),
    args.tx.get(legacyRef),
  ]);

  if (scopedSnap.exists) {
    const data = scopedSnap.data() as WalletDoc;
    return {id: scopedSnap.id, ref: scopedRef, data};
  }

  if (legacySnap.exists) {
    const legacyData = legacySnap.data() as WalletDoc;
    if (String(legacyData.tenantId ?? "") === args.tenantId) {
      return {id: legacySnap.id, ref: legacyRef, data: legacyData};
    }
  }

  return null;
}

async function assertCallerCanIssueBonus(args: {
  db: FirebaseFirestore.Firestore;
  callerUid: string;
  targetUserId: string;
}): Promise<void> {
  if (args.callerUid === args.targetUserId) {
    return;
  }

  const callerSnap = await args.db.collection("users").doc(args.callerUid).get();
  const callerData = callerSnap.data() as Record<string, unknown> | undefined;
  if (!callerSnap.exists || callerData?.userType !== "superadmin" || callerData?.status !== "active") {
    throw new HttpsError("permission-denied", "Only the user or an active superadmin can issue registration bonus.");
  }
}

export const issueRegistrationBonus = onCall({region: "asia-south1"}, async (request) => {
  if (!request.auth?.uid) {
    throw new HttpsError("unauthenticated", "Authentication is required.");
  }

  const targetUserId = String((request.data as {userId?: unknown})?.userId ?? "").trim();
  const tenantId = String((request.data as {tenantId?: unknown})?.tenantId ?? "").trim();

  if (!targetUserId || !tenantId) {
    throw new HttpsError("invalid-argument", "userId and tenantId are required.");
  }

  const db = getFirestore();
  await assertCallerCanIssueBonus({
    db,
    callerUid: request.auth.uid,
    targetUserId,
  });

  const [userSnap, tenantSnap] = await Promise.all([
    db.collection("users").doc(targetUserId).get(),
    db.collection("tenants").doc(tenantId).get(),
  ]);

  if (!userSnap.exists) {
    throw new HttpsError("not-found", "User profile not found.");
  }

  const userData = userSnap.data() as Record<string, unknown>;
  const userType = String(userData.userType ?? "").trim();
  if (userType !== "company" && userType !== "professional" && userType !== "individual") {
    return {status: "skipped", reason: "wallet-ineligible-user-type"};
  }

  if (String(userData.tenantId ?? "") !== tenantId) {
    throw new HttpsError("failed-precondition", "User does not belong to the requested tenant.");
  }

  const tenantData = (tenantSnap.data() as TenantDoc | undefined) ?? {};
  const registrationCoins = Math.max(
    0,
    Math.floor(Number(tenantData.walletConfig?.registrationFreeCoins ?? 10)),
  );
  const openingCoins = getTenantOpeningCoins(tenantData);
  const topupChunk = getTopupChunk(openingCoins);

  if (registrationCoins <= 0) {
    return {status: "skipped", reason: "no-registration-bonus"};
  }

  const userName = String(userData.fullName ?? userData.name ?? "User").trim() || "User";

  const result = await db.runTransaction(async (tx) => {
    const existingWallet = await resolveWalletInTransaction({
      tx,
      db,
      userId: targetUserId,
      tenantId,
    });

    const scopedWalletId = buildWalletId(targetUserId, tenantId);
    const userWalletRef = existingWallet?.ref ?? db.collection("wallets").doc(scopedWalletId);
    const userWalletId = existingWallet?.id ?? scopedWalletId;
    const userWalletData = existingWallet?.data ?? {
      userId: targetUserId,
      tenantId,
      userType: userType as WalletDoc["userType"],
      userName,
      totalIssuedCoins: 0,
      utilizedCoins: 0,
      availableCoins: 0,
      createdBy: targetUserId,
      createdAt: undefined,
      updatedAt: undefined,
    };

    const priorBonusTxQuery = db.collection("walletTransactions").where("walletId", "==", userWalletId);
    const priorBonusTxSnap = await tx.get(priorBonusTxQuery);
    const alreadyCredited = priorBonusTxSnap.docs.some((row: QueryDocumentSnapshot) => {
      const data = row.data() as Record<string, unknown>;
      return String(data.source ?? "") === "registration" && String(data.reason ?? "") === "Registration bonus";
    });

    if (alreadyCredited) {
      return {status: "already-credited" as const};
    }

    const treasuryWalletId = buildTenantTreasuryWalletId(tenantId);
    const treasuryWalletRef = db.collection("wallets").doc(treasuryWalletId);
    const treasuryWalletSnap = await tx.get(treasuryWalletRef);
    const treasuryWalletData: WalletDoc = (treasuryWalletSnap.data() as WalletDoc | undefined) ?? {
      userId: TREASURY_OWNER_USER_ID,
      tenantId,
      userType: "superadmin",
      userName: "Tenant Treasury",
      totalIssuedCoins: openingCoins,
      utilizedCoins: 0,
      availableCoins: openingCoins,
      createdBy: request.auth?.uid ?? targetUserId,
      updatedBy: request.auth?.uid ?? targetUserId,
      createdAt: undefined,
      updatedAt: undefined,
    };

    let treasuryAvailable = Number(treasuryWalletData.availableCoins ?? 0);
    let treasuryUtilized = Number(treasuryWalletData.utilizedCoins ?? 0);
    let treasuryIssued = Number(treasuryWalletData.totalIssuedCoins ?? 0);
    let topupCoinsAdded = 0;

    while (!Number.isFinite(treasuryAvailable) || treasuryAvailable < registrationCoins) {
      treasuryAvailable = Number.isFinite(treasuryAvailable) ? treasuryAvailable : 0;
      treasuryAvailable += topupChunk;
      treasuryIssued += topupChunk;
      topupCoinsAdded += topupChunk;
    }

    tx.set(
      userWalletRef,
      {
        userId: targetUserId,
        tenantId,
        userType,
        userName,
        totalIssuedCoins: Number(userWalletData.totalIssuedCoins ?? 0) + registrationCoins,
        utilizedCoins: Number(userWalletData.utilizedCoins ?? 0),
        availableCoins: Number(userWalletData.availableCoins ?? 0) + registrationCoins,
        createdBy: userWalletData.createdBy ?? targetUserId,
        updatedBy: request.auth?.uid ?? targetUserId,
        createdAt: userWalletData.createdAt ?? FieldValue.serverTimestamp(),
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
        availableCoins: treasuryAvailable - registrationCoins,
        utilizedCoins: treasuryUtilized + registrationCoins,
        createdBy: treasuryWalletData.createdBy ?? request.auth?.uid ?? targetUserId,
        updatedBy: request.auth?.uid ?? targetUserId,
        createdAt: treasuryWalletData.createdAt ?? FieldValue.serverTimestamp(),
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
        reason: "Treasury auto top-up on registration bonus",
        source: WALLET_TX_SOURCE.MANUAL_OFFLINE_ALLOCATION,
        createdBy: request.auth?.uid ?? targetUserId,
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    const userTxRef = db.collection("walletTransactions").doc();
    tx.set(userTxRef, {
      walletId: userWalletId,
      userId: targetUserId,
      tenantId,
      userType,
      userName,
      transactionType: "credit",
      coins: registrationCoins,
      reason: "Registration bonus",
      source: WALLET_TX_SOURCE.REGISTRATION,
      createdBy: request.auth?.uid ?? targetUserId,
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
      coins: registrationCoins,
      reason: `Registration bonus issued to ${userName}`,
      source: WALLET_TX_SOURCE.REGISTRATION,
      beneficiaryUserId: targetUserId,
      createdBy: request.auth?.uid ?? targetUserId,
      createdAt: FieldValue.serverTimestamp(),
    });

    return {status: "credited" as const};
  });

  return result;
});
