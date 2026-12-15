const DEFAULT_TREASURY_OPENING_COINS = 100000;
const TREASURY_WALLET_PREFIX = "treasury::";
export const TREASURY_OWNER_USER_ID = "9767676738";

type SupportedWalletUserType = "company" | "professional" | "individual" | "superadmin";

type UserDocLike = {
	userType?: unknown;
	associatedCompanyId?: unknown;
	tenantId?: unknown;
	fullName?: unknown;
	name?: unknown;
};

export type EarningsRecipient = {
	walletUserId: string;
	walletUserType: SupportedWalletUserType;
	walletUserName: string;
	sourceUserId: string;
	sourceUserType: SupportedWalletUserType;
	associatedCompanyId?: string;
};

export const WALLET_TX_SOURCE = {
	REGISTRATION: "registration",
	PROFILE_COMPLETION: "profile-completion",
	REFERRAL: "referral",
	ASSIGNMENT: "assignment",
	PROMOTION: "promotion",
	MANUAL_OFFLINE_ALLOCATION: "manual_offline_allocation",
	CASHOUT: "cashout",
} as const;

export function buildTenantTreasuryWalletId(tenantId: string): string {
	return `${TREASURY_WALLET_PREFIX}${String(tenantId).trim()}`;
}

export function getTenantOpeningCoins(tenantData: unknown): number {
	const value = Number(
		(tenantData as {walletConfig?: {superAdminOpeningCoins?: unknown}} | undefined)
			?.walletConfig?.superAdminOpeningCoins ?? DEFAULT_TREASURY_OPENING_COINS,
	);
	if (!Number.isFinite(value)) {
		return DEFAULT_TREASURY_OPENING_COINS;
	}
	return Math.max(0, Math.floor(value));
}

export function getTopupChunk(openingCoins: number): number {
	return Math.max(1, Math.floor(openingCoins || DEFAULT_TREASURY_OPENING_COINS));
}

function normalizeUserType(value: unknown): SupportedWalletUserType {
	const normalized = String(value ?? "").trim().toLowerCase();
	if (
		normalized === "company" ||
		normalized === "professional" ||
		normalized === "individual" ||
		normalized === "superadmin"
	) {
		return normalized;
	}
	return "individual";
}

function resolveDisplayName(data: UserDocLike | undefined, fallback: string): string {
	return String(data?.fullName ?? data?.name ?? fallback).trim() || fallback;
}

export async function resolveEarningsRecipientForUser(args: {
	db: FirebaseFirestore.Firestore;
	tenantId: string;
	userId: string;
	fallbackName?: string;
}): Promise<EarningsRecipient> {
	const sourceUserId = args.userId.trim();
	if (!sourceUserId) {
		throw new Error("userId is required to resolve earnings recipient.");
	}

	const sourceSnap = await args.db.collection("users").doc(sourceUserId).get();
	const sourceData = (sourceSnap.data() as UserDocLike | undefined) ?? undefined;
	const sourceUserType = normalizeUserType(sourceData?.userType);
	const sourceUserName = resolveDisplayName(sourceData, args.fallbackName ?? "User");
	const associatedCompanyId = String(sourceData?.associatedCompanyId ?? "").trim();
	const sourceTenantId = String(sourceData?.tenantId ?? "").trim();

	if (sourceTenantId && sourceTenantId !== args.tenantId) {
		throw new Error("User does not belong to the requested tenant.");
	}

	if (sourceUserType === "professional" && associatedCompanyId) {
		const companySnap = await args.db.collection("users").doc(associatedCompanyId).get();
		const companyData = (companySnap.data() as UserDocLike | undefined) ?? undefined;
		const companyTenantId = String(companyData?.tenantId ?? "").trim();
		if (companySnap.exists && (!companyTenantId || companyTenantId === args.tenantId)) {
			return {
				walletUserId: associatedCompanyId,
				walletUserType: "company",
				walletUserName: resolveDisplayName(companyData, sourceUserName),
				sourceUserId,
				sourceUserType,
				associatedCompanyId,
			};
		}
	}

	return {
		walletUserId: sourceUserId,
		walletUserType: sourceUserType,
		walletUserName: sourceUserName,
		sourceUserId,
		sourceUserType,
		...(associatedCompanyId ? {associatedCompanyId} : {}),
	};
}
