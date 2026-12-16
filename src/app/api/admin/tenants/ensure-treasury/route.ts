import { NextRequest, NextResponse } from "next/server";
import { requireAuthUser } from "@/lib/auth/server";
import { adminDb } from "@/server/db";
import { buildTenantTreasuryWalletId, TREASURY_OWNER_USER_ID, WALLET_TX_SOURCE } from "@/server/functions/wallets/treasury";
import { doc, serverTimestamp } from "@/lib/db/firestore";

type UserDoc = {
  userType?: "superadmin" | "company" | "professional" | "individual";
  status?: "active" | "inactive";
};

type EnsureTreasuryBody = {
  tenantId?: string;
  openingCoins?: number;
};

export async function POST(request: NextRequest) {
  try {
    const authUser = await requireAuthUser(request);
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const actorSnap = await adminDb.getDoc(doc({}, "users", authUser.id));
    const actor = actorSnap.exists() ? { id: actorSnap.id, ...(actorSnap.data() as UserDoc) } : null;
    if (!actor || actor.userType !== "superadmin" || actor.status !== "active") {
      return NextResponse.json({ error: "Only active superadmins can ensure tenant treasury wallet." }, { status: 403 });
    }

    const body = (await request.json()) as EnsureTreasuryBody;
    const tenantId = String(body.tenantId ?? "").trim().toLowerCase();
    if (!tenantId) {
      return NextResponse.json({ error: "tenantId is required." }, { status: 400 });
    }

    const openingCoins = Math.max(0, Math.floor(Number(body.openingCoins ?? 0)));
    const walletId = buildTenantTreasuryWalletId(tenantId);
    const walletRef = doc({}, "wallets", walletId);

    let created = false;
    await adminDb.runTransaction({}, async (tx) => {
      const walletSnap = await tx.get(walletRef);
      if (walletSnap.exists()) {
        return;
      }

      created = true;
      tx.set(walletRef, {
        userId: TREASURY_OWNER_USER_ID,
        tenantId,
        userType: "superadmin",
        userName: "Tenant Treasury",
        totalIssuedCoins: openingCoins,
        utilizedCoins: 0,
        availableCoins: openingCoins,
        createdBy: actor.id,
        updatedBy: actor.id,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (openingCoins > 0) {
        const txRef = doc({}, "walletTransactions");
        tx.set(txRef, {
          walletId,
          userId: TREASURY_OWNER_USER_ID,
          tenantId,
          userType: "superadmin",
          userName: "Tenant Treasury",
          transactionType: "credit",
          reason: "Tenant treasury opening balance",
          source: WALLET_TX_SOURCE.MANUAL_OFFLINE_ALLOCATION,
          coins: openingCoins,
          createdBy: actor.id,
          createdAt: serverTimestamp(),
        });
      }
    });

    return NextResponse.json({ status: "ok", walletId, created });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Internal error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
