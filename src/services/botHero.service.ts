import { collection, doc, getDoc, getDocs, Timestamp, query, serverTimestamp, setDoc, where } from "@/lib/db/firestore";
import { httpsCallable } from "@/lib/db/functions";
import { getDownloadURL, ref, uploadBytes } from "@/lib/db/storage";
import { db, functions, storage } from "@/services/firebase";
import { sendAdminAlertToMasterSuperadmin, sendNotificationToUser } from "@/services/notification.service";
import { BOT_HERO_DURATION_UNITS, type BotHeroDurationUnit, type BotHeroPackageFormValues, type BotHeroPackageRecord, type BotHeroRequestRecord } from "@/types/botHero";

const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const number = (value: unknown, fallback = 0) => Number(value) || fallback;
const unit = (value: unknown): BotHeroDurationUnit => BOT_HERO_DURATION_UNITS.includes(value as BotHeroDurationUnit) ? value as BotHeroDurationUnit : "weeks";
type Data = Record<string, unknown>;
function mapPackage(id: string, row: Data): BotHeroPackageRecord {
  return {
    id, name: text(row.name), description: text(row.description) || undefined, imageUrl: text(row.imageUrl) || undefined,
    imagePath: text(row.imagePath) || undefined, durationValue: number(row.durationValue), durationUnit: unit(row.durationUnit),
    credits: number(row.credits), active: row.active === true, sortOrder: number(row.sortOrder, 99),
    createdBy: text(row.createdBy), updatedBy: text(row.updatedBy),
    createdAt: row.createdAt as BotHeroPackageRecord["createdAt"], updatedAt: row.updatedAt as BotHeroPackageRecord["updatedAt"],
  };
}
function mapRequest(id: string, row: Data): BotHeroRequestRecord {
  return {
    id, tenantId: text(row.tenantId), professionalId: text(row.professionalId), professionalName: text(row.professionalName),
    professionalAvatar: text(row.professionalAvatar), packageId: text(row.packageId), packageName: text(row.packageName),
    durationValue: number(row.durationValue), durationUnit: unit(row.durationUnit), credits: number(row.credits),
    walletTransactionId: text(row.walletTransactionId), status: (text(row.status) || "pending") as BotHeroRequestRecord["status"],
    preferredStartDate: text(row.preferredStartDate) || undefined, approvedStartDate: text(row.approvedStartDate) || undefined,
    approvedEndDate: text(row.approvedEndDate) || undefined, approvedBy: text(row.approvedBy) || undefined,
    deniedBy: text(row.deniedBy) || undefined, denialReason: text(row.denialReason) || undefined,
    refundTransactionId: text(row.refundTransactionId) || undefined,
    approvedAt: row.approvedAt as BotHeroRequestRecord["approvedAt"], deniedAt: row.deniedAt as BotHeroRequestRecord["deniedAt"],
    requestedAt: row.requestedAt as BotHeroRequestRecord["requestedAt"], createdAt: row.createdAt as BotHeroRequestRecord["createdAt"],
    updatedAt: row.updatedAt as BotHeroRequestRecord["updatedAt"],
  };
}
export async function listBotHeroPackages(tenantId?: string): Promise<BotHeroPackageRecord[]> {
  if (tenantId?.trim()) {
    const snapshot = await getDoc(doc(db, "earningPackages", tenantId.trim()));
    if (snapshot.exists()) {
      const packages = snapshot.data().botPackages;
      return (Array.isArray(packages) ? packages as Data[] : []).map((row) => mapPackage(text(row.id), row)).sort((a, b) => a.sortOrder - b.sortOrder);
    }
  }
  const snapshot = await getDocs(collection(db, "botHeroPackages"));
  return snapshot.docs.map((entry) => mapPackage(entry.id, entry.data())).sort((a, b) => a.sortOrder - b.sortOrder);
}
export async function listBotHeroPackagesFromEarning(tenantId: string): Promise<BotHeroPackageRecord[]> {
  return tenantId.trim() ? listBotHeroPackages(tenantId) : [];
}
export async function listActiveBotHeroPackages(tenantId?: string): Promise<BotHeroPackageRecord[]> {
  return (await listBotHeroPackages(tenantId)).filter((row) => row.active);
}
export async function saveBotHeroPackage(values: BotHeroPackageFormValues, operatorId: string, options?: boolean | { isNew?: boolean; tenantId?: string }): Promise<void> {
  const settings = typeof options === "boolean" ? { isNew: options } : options ?? {};
  const id = values.id ?? doc(collection(db, "botHeroPackages")).id;
  const payload = {
    name: values.name.trim(), description: values.description.trim(), imageUrl: values.imageUrl.trim() || null,
    imagePath: values.imagePath.trim() || null, durationValue: Number(values.durationValue), durationUnit: values.durationUnit,
    credits: Number(values.credits), active: values.active, sortOrder: Number(values.sortOrder) || 99,
    updatedBy: operatorId, updatedAt: Timestamp.now(),
  };
  if (settings.tenantId?.trim()) {
    const reference = doc(db, "earningPackages", settings.tenantId.trim());
    const snapshot = await getDoc(reference);
    const configured = snapshot.data()?.botPackages;
    const packages: Data[] = Array.isArray(configured) ? [...configured] : [];
    const index = packages.findIndex((row) => row.id === id);
    const previous = index >= 0 ? packages[index] : {};
    const row = { ...previous, ...payload, id, createdBy: previous.createdBy ?? operatorId, createdAt: previous.createdAt ?? Timestamp.now() };
    if (index >= 0) packages[index] = row; else packages.push(row);
    packages.sort((a, b) => number(a.sortOrder, 99) - number(b.sortOrder, 99));
    await setDoc(reference, {
      tenantId: settings.tenantId.trim(), botPackages: packages, updatedAt: serverTimestamp(),
      ...(!snapshot.exists() ? { createdAt: serverTimestamp() } : {}),
    }, { merge: true });
  } else {
    await setDoc(doc(db, "botHeroPackages", id), {
      ...payload, ...((settings.isNew ?? !values.id) ? { createdBy: operatorId, createdAt: serverTimestamp() } : {}),
    }, { merge: true });
  }
}
export function validateBotHeroPackageForm(values: BotHeroPackageFormValues): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!values.name.trim()) errors.name = "Package name is required.";
  if (!values.durationValue.trim() || !Number.isSafeInteger(Number(values.durationValue)) || Number(values.durationValue) <= 0) errors.durationValue = "Duration must be a positive whole number.";
  if (!values.credits.trim() || !Number.isSafeInteger(Number(values.credits)) || Number(values.credits) < 0) errors.credits = "Credits must be a non-negative whole number.";
  return errors;
}
export function getBotHeroPackageSummary(pkg: BotHeroPackageRecord): string { return `${pkg.durationValue} ${pkg.durationUnit} • ${pkg.credits} credits`; }
export function validateBotHeroPackageImageFile(file: File): string | null {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) return "Use a JPG, PNG, or WebP image.";
  return file.size > 2 * 1024 * 1024 ? "Image must be 2MB or smaller." : null;
}
export async function uploadBotHeroPackageImage(args: { packageId: string; file: File }): Promise<{ imageUrl: string; imagePath: string }> {
  const extension = args.file.name.split(".").pop()?.toLowerCase() ?? "jpg";
  const imagePath = `botHeroPackages/${args.packageId}/image.${["jpg", "jpeg", "png", "webp"].includes(extension) ? extension : "jpg"}`;
  const reference = ref(storage, imagePath);
  await uploadBytes(reference, args.file, { contentType: args.file.type });
  return { imageUrl: await getDownloadURL(reference), imagePath };
}
export function calcEndDate(startDate: string, value: number, durationUnit: BotHeroDurationUnit): string {
  const date = new Date(startDate);
  date.setUTCDate(date.getUTCDate() + value * (durationUnit === "weeks" ? 7 : 1));
  return date.toISOString().slice(0, 10);
}
export async function listPendingBotHeroRequests(tenantId?: string): Promise<BotHeroRequestRecord[]> {
  const snapshot = await getDocs(query(collection(db, "botHeroRequests"), where("status", "==", "pending")));
  return snapshot.docs.map((entry) => mapRequest(entry.id, entry.data())).filter((row) => !tenantId || row.tenantId === tenantId)
    .sort((a, b) => (a.createdAt?.toMillis() ?? 0) - (b.createdAt?.toMillis() ?? 0));
}
export async function listBotHeroRequestsForProfessional(professionalId: string): Promise<BotHeroRequestRecord[]> {
  const snapshot = await getDocs(query(collection(db, "botHeroRequests"), where("professionalId", "==", professionalId)));
  return snapshot.docs.map((entry) => mapRequest(entry.id, entry.data())).sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
}
export async function getActiveBotHero(tenantId: string): Promise<BotHeroRequestRecord | null> {
  const now = new Date().toISOString().slice(0, 10);
  const snapshot = await getDocs(query(collection(db, "botHeroRequests"), where("tenantId", "==", tenantId), where("status", "==", "approved"), where("approvedStartDate", "<=", now)));
  return snapshot.docs.map((entry) => mapRequest(entry.id, entry.data())).find((row) => row.approvedEndDate && row.approvedEndDate >= now) ?? null;
}
export async function checkBotHeroDatesOverlap(tenantId: string, startDate: string, endDate: string, excludeRequestId?: string): Promise<boolean> {
  const snapshot = await getDocs(query(collection(db, "botHeroRequests"), where("tenantId", "==", tenantId), where("status", "in", ["approved", "active"])));
  return snapshot.docs.some((entry) => {
    const row = mapRequest(entry.id, entry.data());
    return entry.id !== excludeRequestId && !!row.approvedStartDate && !!row.approvedEndDate && startDate <= row.approvedEndDate && endDate >= row.approvedStartDate;
  });
}
export async function submitBotHeroRequest(args: {
  tenantId: string; professionalId: string; professionalName: string; professionalAvatar: string;
  pkg: BotHeroPackageRecord; preferredStartDate?: string;
}): Promise<void> {
  const { data } = await httpsCallable<object, { requestId: string }>(functions, "submitMemberBotHero")({
    tenantId: args.tenantId, packageId: args.pkg.id, preferredStartDate: args.preferredStartDate ?? "", operationId: crypto.randomUUID(),
  });
  try {
    await sendNotificationToUser({
      tenantId: args.tenantId, userId: args.professionalId, notificationType: "botHeroRequested",
      templateVariables: { recipientName: args.professionalName }, metadata: { requestId: data.requestId },
    });
    await sendAdminAlertToMasterSuperadmin({
      tenantId: args.tenantId, notificationType: "adminBotHeroAlert",
      templateVariables: { tenantName: args.tenantId }, metadata: { requestId: data.requestId },
    });
  } catch { /* Notification delivery must not change a committed request. */ }
}
export async function approveBotHeroRequest(args: { requestId: string; request: BotHeroRequestRecord; startDate: string; operatorId: string }): Promise<void> {
  const { data } = await httpsCallable<object, { approvedEndDate: string }>(functions, "decideMemberBotHero")({
    requestId: args.requestId, decision: "approve", startDate: args.startDate,
  });
  try {
    await sendNotificationToUser({
      tenantId: args.request.tenantId, userId: args.request.professionalId, notificationType: "botHeroApproved",
      templateVariables: { recipientName: args.request.professionalName, approvedStartDate: args.startDate, approvedEndDate: data.approvedEndDate },
      metadata: { requestId: args.requestId },
    });
  } catch { /* Notification delivery must not change a committed decision. */ }
}
export async function denyBotHeroRequest(args: { requestId: string; request: BotHeroRequestRecord; operatorId: string; reason?: string }): Promise<void> {
  await httpsCallable(functions, "decideMemberBotHero")({ requestId: args.requestId, decision: "deny", reason: args.reason ?? "" });
  try {
    await sendNotificationToUser({
      tenantId: args.request.tenantId, userId: args.request.professionalId, notificationType: "botHeroDenied",
      templateVariables: { recipientName: args.request.professionalName, reason: args.reason ?? "Request denied" },
      metadata: { requestId: args.requestId },
    });
  } catch { /* Notification delivery must not change a committed decision. */ }
}
