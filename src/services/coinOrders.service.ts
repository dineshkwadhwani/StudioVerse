import {
  collection,
  getDocs,
  orderBy,
  query,
  where,
} from "@/lib/db/firestore";
import { db } from "@/services/firebase";
import type { CoinOrderRecord, CoinOrderStatus } from "@/types/coinOrder";
import type { WalletUserType } from "@/types/wallet";

const COLLECTION = "coinOrders";

function toStr(v: unknown): string {
  return String(v ?? "").trim();
}

function mapOrder(id: string, data: Record<string, unknown>): CoinOrderRecord {
  return {
    id,
    userId: toStr(data.userId),
    userName: toStr(data.userName),
    tenantId: toStr(data.tenantId),
    userType: (toStr(data.userType) || "individual") as WalletUserType,
    packageId: toStr(data.packageId),
    packageName: toStr(data.packageName),
    credits: typeof data.credits === "number" ? data.credits : Number(data.credits) || 0,
    priceInr: typeof data.priceInr === "number" ? data.priceInr : Number(data.priceInr) || 0,
    status: (toStr(data.status) || "pending") as CoinOrderStatus,
    createdAt: data.createdAt as CoinOrderRecord["createdAt"],
    updatedAt: data.updatedAt as CoinOrderRecord["updatedAt"],
  };
}

export async function listAllCoinOrders(): Promise<CoinOrderRecord[]> {
  const snap = await getDocs(
    query(collection(db, COLLECTION), orderBy("createdAt", "desc"))
  );
  return snap.docs.map((d) => mapOrder(d.id, d.data() as Record<string, unknown>));
}

export async function listCoinOrdersForUser(userId: string, tenantId: string): Promise<CoinOrderRecord[]> {
  const snap = await getDocs(
    query(
      collection(db, COLLECTION),
      where("userId", "==", userId),
      where("tenantId", "==", tenantId),
      orderBy("createdAt", "desc")
    )
  );
  return snap.docs.map((d) => mapOrder(d.id, d.data() as Record<string, unknown>));
}
