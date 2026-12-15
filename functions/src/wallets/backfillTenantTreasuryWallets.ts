import {FieldValue, getFirestore} from "firebase-admin/firestore";
import {HttpsError, onCall} from "firebase-functions/v2/https";
import {buildTenantTreasuryWalletId, getTenantOpeningCoins, TREASURY_OWNER_USER_ID, WALLET_TX_SOURCE} from "./treasury";

async function assertActiveSuperadmin(uid: string): Promise<void> {
	const db = getFirestore();
	const directUserSnap = await db.collection("users").doc(uid).get();
	if (directUserSnap.exists) {
		const data = directUserSnap.data() as Record<string, unknown>;
		if (data.userType === "superadmin" && data.status === "active") {
			return;
		}
	}

	const byUid = await db.collection("users").where("uid", "==", uid).limit(1).get();
	if (!byUid.empty) {
		const data = byUid.docs[0].data() as Record<string, unknown>;
		if (data.userType === "superadmin" && data.status === "active") {
			return;
		}
	}

	throw new HttpsError("permission-denied", "Only active superadmins can run treasury backfill.");
}

export const backfillTenantTreasuryWallets = onCall({region: "asia-south1"}, async (request) => {
	if (!request.auth?.uid) {
		throw new HttpsError("unauthenticated", "Authentication is required.");
	}

	await assertActiveSuperadmin(request.auth.uid);

	const db = getFirestore();
	const payload = (request.data ?? {}) as { tenantId?: unknown };
	const targetTenantId = String(payload.tenantId ?? "").trim();

	const tenantsSnap = targetTenantId
		? await db.collection("tenants").where("tenantId", "==", targetTenantId).limit(1).get()
		: await db.collection("tenants").get();

	let created = 0;
	let skipped = 0;

	for (const tenantDoc of tenantsSnap.docs) {
		const tenantData = tenantDoc.data() as Record<string, unknown>;
		const tenantId = String(tenantData.tenantId ?? tenantDoc.id).trim();
		if (!tenantId) {
			skipped += 1;
			continue;
		}
		const treasuryWalletId = buildTenantTreasuryWalletId(tenantId);
		const treasuryRef = db.collection("wallets").doc(treasuryWalletId);

		await db.runTransaction(async (tx) => {
			const treasurySnap = await tx.get(treasuryRef);
			if (treasurySnap.exists) {
				skipped += 1;
				return;
			}

			const openingCoins = getTenantOpeningCoins(tenantDoc.data());
			tx.set(treasuryRef, {
				userId: TREASURY_OWNER_USER_ID,
				tenantId,
				userType: "superadmin",
				userName: "Tenant Treasury",
				totalIssuedCoins: openingCoins,
				utilizedCoins: 0,
				availableCoins: openingCoins,
				createdBy: request.auth?.uid,
				updatedBy: request.auth?.uid,
				createdAt: FieldValue.serverTimestamp(),
				updatedAt: FieldValue.serverTimestamp(),
			});

			if (openingCoins > 0) {
				const txRef = db.collection("walletTransactions").doc();
				tx.set(txRef, {
					walletId: treasuryWalletId,
					userId: TREASURY_OWNER_USER_ID,
					tenantId,
					userType: "superadmin",
					userName: "Tenant Treasury",
					transactionType: "credit",
					coins: openingCoins,
					reason: "Tenant treasury backfill opening balance",
					source: WALLET_TX_SOURCE.MANUAL_OFFLINE_ALLOCATION,
					createdBy: request.auth?.uid,
					createdAt: FieldValue.serverTimestamp(),
				});
			}

			created += 1;
		});
	}

	return {
		status: "ok",
		totalTenants: tenantsSnap.size,
		created,
		skipped,
	};
});
