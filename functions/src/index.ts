/**
 * Import function triggers from their respective submodules:
 *
 * import {onCall} from "firebase-functions/v2/https";
 * import {onDocumentWritten} from "firebase-functions/v2/firestore";
 *
 * See a full list of supported triggers at https://firebase.google.com/docs/functions
 */

import {setGlobalOptions} from "firebase-functions";
import {onRequest} from "firebase-functions/https";
import * as logger from "firebase-functions/logger";
import {initializeApp} from "firebase-admin/app";
import {getFirestore, FieldValue} from "firebase-admin/firestore";
import {createProgram} from "./programs/createProgram";
import {updateProgram} from "./programs/updateProgram";
import {createEvent} from "./events/createEvent";
import {updateEvent} from "./events/updateEvent";
import {createAssessment} from "./assessments/createAssessment";
import {updateAssessment} from "./assessments/updateAssessment";
import {testGroqPrompt} from "./ai/testGroqPrompt";
import {issueRegistrationBonus} from "./wallets/issueRegistrationBonus";
import {issueProfileCompletionReward} from "./wallets/issueProfileCompletionReward";
import {processReferralJoinWithTreasury} from "./referrals/processReferralJoinWithTreasury";
import {backfillTenantTreasuryWallets} from "./wallets/backfillTenantTreasuryWallets";
import {returnDebitsToTreasury} from "./wallets/returnDebitsToTreasury";
import {runScheduledNotifications} from "./notifications/runScheduledNotifications";
import {unlockLead} from "./messaging/unlockLead";
import {sendIntroMessage} from "./messaging/sendIntroMessage";
import {unlockMessage} from "./messaging/unlockMessage";
import {claimInvitation} from "./auth/claimInvitation";
import { seedTaxonomyFromXlsx } from "./admin/seedTaxonomyFromXlsx";
import { seedLanguages } from "./admin/seedLanguages";
import { seedCompetencies } from "./admin/seedCompetencies";
import {
	seedEarningPackages,
	seedCreditPackages,
	seedPromotionPackages,
	seedListingPackages,
	seedBotPackages,
	seedLeadPackages,
} from "./admin/seedEarningPackages";

// Start writing functions
// https://firebase.google.com/docs/functions/typescript

// For cost control, you can set the maximum number of containers that can be
// running at the same time. This helps mitigate the impact of unexpected
// traffic spikes by instead downgrading performance. This limit is a
// per-function limit. You can override the limit for each function using the
// `maxInstances` option in the function's options, e.g.
// `onRequest({ maxInstances: 5 }, (req, res) => { ... })`.
// NOTE: setGlobalOptions does not apply to functions using the v1 API. V1
// functions should each use functions.runWith({ maxInstances: 10 }) instead.
// In the v1 API, each function can only serve one request per container, so
// this will be the maximum concurrent request count.
setGlobalOptions({ maxInstances: 10 });

initializeApp();

type SeedPayload = {
	name: string;
	email: string;
	phoneE164: string;
};

const DEFAULT_MASTER_SUPERADMIN: SeedPayload = {
	name: "StudioVerse Admin",
	email: "thecoachdinesh@gmail.com",
	phoneE164: "+919767676738",
};

function normalizePhone(phoneInput: string): string {
	const trimmed = phoneInput.trim();
	const digits = trimmed.replace(/\D/g, "");

	if (trimmed.startsWith("+")) {
		return `+${digits}`;
	}

	if (digits.length === 10) {
		return `+91${digits}`;
	}

	if (digits.length > 10 && digits.startsWith("91")) {
		return `+${digits}`;
	}

	return `+${digits}`;
}

export const seedInitialSuperadmin = onRequest(async (req, res) => {
	if (req.method !== "POST") {
		res.status(405).json({ error: "Method not allowed. Use POST." });
		return;
	}

	const seedKey = req.header("x-seed-key") ?? "";
	const configuredSeedKey = process.env.SUPERADMIN_SEED_KEY;

	if (!configuredSeedKey) {
		res.status(500).json({
			error: "Missing app.seed_key in Firebase Functions config.",
		});
		return;
	}

	if (seedKey !== configuredSeedKey) {
		res.status(401).json({ error: "Unauthorized seed request." });
		return;
	}

	try {
		const payload = (req.body ?? {}) as Partial<SeedPayload>;
		const finalData: SeedPayload = {
			name: payload.name?.trim() || DEFAULT_MASTER_SUPERADMIN.name,
			email: payload.email?.trim() || DEFAULT_MASTER_SUPERADMIN.email,
			phoneE164: normalizePhone(payload.phoneE164 ?? DEFAULT_MASTER_SUPERADMIN.phoneE164),
		};

		const db = getFirestore();
		const usersRef = db.collection("users");

		const existing = await usersRef
			.where("userType", "==", "superadmin")
			.where("phoneE164", "==", finalData.phoneE164)
			.limit(1)
			.get();

		if (!existing.empty) {
			const docRef = existing.docs[0].ref;
			await docRef.set(
				{
					name: finalData.name,
					email: finalData.email,
					phoneE164: finalData.phoneE164,
					userType: "superadmin",
					status: "active",
					tenantId: "platform",
					updatedAt: FieldValue.serverTimestamp(),
				},
				{merge: true}
			);

			res.status(200).json({
				status: "already-exists-updated",
				id: docRef.id,
				phoneE164: finalData.phoneE164,
			});
			return;
		}

		const docRef = await usersRef.add({
			name: finalData.name,
			email: finalData.email,
			phoneE164: finalData.phoneE164,
			userType: "superadmin",
			status: "active",
			tenantId: "platform",
			createdAt: FieldValue.serverTimestamp(),
			updatedAt: FieldValue.serverTimestamp(),
		});

		res.status(201).json({
			status: "created",
			id: docRef.id,
			phoneE164: finalData.phoneE164,
		});
	} catch (error) {
		logger.error("seedInitialSuperadmin failed", error);
		res.status(500).json({ error: "Seed operation failed." });
	}
});

export {
	createProgram,
	updateProgram,
	createEvent,
	updateEvent,
	createAssessment,
	updateAssessment,
	testGroqPrompt,
	issueRegistrationBonus,
	issueProfileCompletionReward,
	processReferralJoinWithTreasury,
	backfillTenantTreasuryWallets,
	returnDebitsToTreasury,
	runScheduledNotifications,
	unlockLead,
	sendIntroMessage,
	unlockMessage,
	claimInvitation,
	seedTaxonomyFromXlsx,
	seedLanguages,
	seedCompetencies,
	seedEarningPackages,
	seedCreditPackages,
	seedPromotionPackages,
	seedListingPackages,
	seedBotPackages,
	seedLeadPackages,
};
