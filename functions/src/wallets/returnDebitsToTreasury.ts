import {FieldValue, getFirestore} from "firebase-admin/firestore";
import {onDocumentCreated} from "firebase-functions/v2/firestore";
import {
	buildTenantTreasuryWalletId,
	getTenantOpeningCoins,
	resolveEarningsRecipientForUser,
	TREASURY_OWNER_USER_ID,
	WALLET_TX_SOURCE,
} from "./treasury";

type WalletTransactionDoc = {
	walletId?: unknown;
	userId?: unknown;
	tenantId?: unknown;
	transactionType?: unknown;
	userType?: unknown;
	userName?: unknown;
	coins?: unknown;
	source?: unknown;
	activityType?: unknown;
	activityId?: unknown;
	createdBy?: unknown;
};

const SOURCE_LABELS = new Set<string>([
	WALLET_TX_SOURCE.REGISTRATION,
	WALLET_TX_SOURCE.REFERRAL,
	WALLET_TX_SOURCE.ASSIGNMENT,
	WALLET_TX_SOURCE.PROMOTION,
	WALLET_TX_SOURCE.MANUAL_OFFLINE_ALLOCATION,
	WALLET_TX_SOURCE.CASHOUT,
]);

const ACTIVITY_COLLECTIONS: Record<string, string> = {
	program: "programs",
	event: "events",
	assessment: "assessments",
};

async function lookupActivityOwner(
	db: FirebaseFirestore.Firestore,
	activityType: string,
	activityId: string,
): Promise<string | null> {
	const collectionName = ACTIVITY_COLLECTIONS[activityType.toLowerCase()];
	if (!collectionName || !activityId) return null;
	const snap = await db.collection(collectionName).doc(activityId).get();
	if (!snap.exists) return null;
	const ownerEntityId = String((snap.data() as Record<string, unknown>)?.ownerEntityId ?? "").trim();
	return ownerEntityId || null;
}

export const returnDebitsToTreasury = onDocumentCreated(
	{region: "asia-south1", document: "walletTransactions/{txId}"},
	async (event) => {
		const snapshot = event.data;
		if (!snapshot?.exists) return;

		const txData = snapshot.data() as WalletTransactionDoc;
		const txId = event.params.txId;
		const tenantId = String(txData.tenantId ?? "").trim();
		const transactionType = String(txData.transactionType ?? "").trim().toLowerCase();
		const coins = Math.max(0, Math.floor(Number(txData.coins ?? 0)));

		if (!tenantId || transactionType !== "debit" || coins <= 0) {
			return;
		}

		const source = String(txData.source ?? "").trim().toLowerCase();
		const normalizedSource = SOURCE_LABELS.has(source) ? source : "assignment";
		const walletId = String(txData.walletId ?? "").trim();
		const userType = String(txData.userType ?? "").trim().toLowerCase();
		const assignerUserId = String(txData.userId ?? "").trim();
		const treasuryWalletId = buildTenantTreasuryWalletId(tenantId);

		if (!walletId || walletId === treasuryWalletId || userType === "superadmin") {
			return;
		}

		const db = getFirestore();

		// For assignment debits, check if the activity has a creator-owner different from the assigner.
		// If so, route earnings to the creator (or their company). Otherwise fall through to treasury.
		const activityType = String(txData.activityType ?? "").trim().toLowerCase();
		const activityId = String(txData.activityId ?? "").trim();

		if (source === WALLET_TX_SOURCE.ASSIGNMENT && activityType && activityId) {
			const ownerEntityId = await lookupActivityOwner(db, activityType, activityId);

			if (ownerEntityId && ownerEntityId !== assignerUserId) {
				// Creator-owned content assigned by someone else → earnings go to creator (or company).
				const creatorMarkerRef = db.collection("walletTransactions").doc(`creator-earning-${txId}`);
				const creatorMarkerSnap = await creatorMarkerRef.get();
				if (creatorMarkerSnap.exists) return;

				let recipient;
				try {
					recipient = await resolveEarningsRecipientForUser({
						db,
						tenantId,
						userId: ownerEntityId,
						fallbackName: "Creator",
					});
				} catch {
					// Owner not found or cross-tenant; fall through to treasury.
					recipient = null;
				}

				if (recipient) {
					const creatorScopedWalletId = `${tenantId}::${recipient.walletUserId}`;
					const creatorScopedWalletRef = db.collection("wallets").doc(creatorScopedWalletId);
					const creatorLegacyWalletRef = db.collection("wallets").doc(recipient.walletUserId);

					await db.runTransaction(async (tx) => {
						const idempotencySnap = await tx.get(creatorMarkerRef);
						if (idempotencySnap.exists) return;

						const [scopedSnap, legacySnap] = await Promise.all([
							tx.get(creatorScopedWalletRef),
							tx.get(creatorLegacyWalletRef),
						]);

						const useLegacy =
							!scopedSnap.exists &&
							legacySnap.exists &&
							String((legacySnap.data() as Record<string, unknown>)?.tenantId ?? "") === tenantId;

						const targetWalletRef = useLegacy ? creatorLegacyWalletRef : creatorScopedWalletRef;
						const targetWalletId = useLegacy ? recipient!.walletUserId : creatorScopedWalletId;
						const existingData = (
							(useLegacy ? legacySnap : scopedSnap).exists
								? ((useLegacy ? legacySnap : scopedSnap).data() as Record<string, unknown>)
								: {}
						) as Record<string, unknown>;

						tx.set(
							targetWalletRef,
							{
								userId: recipient!.walletUserId,
								tenantId,
								userType: recipient!.walletUserType,
								userName: recipient!.walletUserName,
								totalIssuedCoins: Number(existingData.totalIssuedCoins ?? 0) + coins,
								availableCoins: Number(existingData.availableCoins ?? 0) + coins,
								utilizedCoins: Number(existingData.utilizedCoins ?? 0),
								createdBy: existingData.createdBy ?? "system",
								updatedBy: "system",
								createdAt: existingData.createdAt ?? FieldValue.serverTimestamp(),
								updatedAt: FieldValue.serverTimestamp(),
							},
							{merge: true},
						);

						tx.set(creatorMarkerRef, {
							walletId: targetWalletId,
							userId: recipient!.walletUserId,
							tenantId,
							userType: recipient!.walletUserType,
							userName: recipient!.walletUserName,
							transactionType: "credit",
							coins,
							reason: `Creator earnings from ${activityType} assignment`,
							source: WALLET_TX_SOURCE.ASSIGNMENT,
							activityType,
							activityId,
							creatorUserId: ownerEntityId,
							linkedTransactionId: txId,
							createdBy: "system",
							createdAt: FieldValue.serverTimestamp(),
						});
					});

					return; // Done — no treasury credit for creator-owned content.
				}
			}
		}

		// Platform-owned content (no ownerEntityId or same as assigner) → return to treasury.
		const tenantSnap = await db.collection("tenants").doc(tenantId).get();
		const openingCoins = getTenantOpeningCoins(tenantSnap.data());
		const markerRef = db.collection("walletTransactions").doc(`treasury-return-${txId}`);
		const treasuryRef = db.collection("wallets").doc(treasuryWalletId);

		await db.runTransaction(async (tx) => {
			const markerSnap = await tx.get(markerRef);
			if (markerSnap.exists) {
				return;
			}

			const treasurySnap = await tx.get(treasuryRef);
			const treasuryData = (treasurySnap.data() as Record<string, unknown> | undefined) ?? {
				userId: TREASURY_OWNER_USER_ID,
				tenantId,
				userType: "superadmin",
				userName: "Tenant Treasury",
				totalIssuedCoins: openingCoins,
				utilizedCoins: 0,
				availableCoins: openingCoins,
				createdBy: "system",
			};

			const updatedAvailable = Number(treasuryData.availableCoins ?? 0) + coins;
			const updatedUtilized = Math.max(0, Number(treasuryData.utilizedCoins ?? 0) - coins);

			tx.set(
				treasuryRef,
				{
					userId: TREASURY_OWNER_USER_ID,
					tenantId,
					userType: "superadmin",
					userName: "Tenant Treasury",
					totalIssuedCoins: Number(treasuryData.totalIssuedCoins ?? openingCoins),
					availableCoins: updatedAvailable,
					utilizedCoins: updatedUtilized,
					createdBy: treasuryData.createdBy ?? "system",
					updatedBy: "system",
					createdAt: treasuryData.createdAt ?? FieldValue.serverTimestamp(),
					updatedAt: FieldValue.serverTimestamp(),
				},
				{merge: true},
			);

			tx.set(markerRef, {
				walletId: treasuryWalletId,
				userId: TREASURY_OWNER_USER_ID,
				tenantId,
				userType: "superadmin",
				userName: "Tenant Treasury",
				transactionType: "credit",
				coins,
				reason: `Treasury return for debit ${txId}`,
				source: normalizedSource,
				createdBy: "system",
				createdAt: FieldValue.serverTimestamp(),
				linkedTransactionId: txId,
			});
		});
	},
);
