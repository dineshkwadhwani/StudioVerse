import "server-only";
import { adminDb } from "@/server/db";
import { collection, doc, limit, query, serverTimestamp, where } from "@/lib/db/firestore";
import type { DocumentSnapshot } from "@/lib/db/firestore";

type NotificationCategory = "botHeroExpiringSoon" | "promotionExpiringSoon" | "listingExpiringSoon";

type NotificationTemplate = {
  subject: string;
  body: string;
};

type JobRunResult = {
  key: string;
  processed: number;
  sent: number;
  skipped: number;
  failed: number;
  message?: string;
};

type NotificationRecipient = {
  userId: string;
  name: string;
  email: string;
};

type SendResult = {
  success: boolean;
  skipped?: boolean;
  message: string;
  providerMessageId?: string;
};

const DEFAULT_NOTIFICATION_TEMPLATES: Record<NotificationCategory, NotificationTemplate> = {
  botHeroExpiringSoon: {
    subject: "Bot Hero period ending soon",
    body: "Dear {{recipientName}},\n\nYour Bot Hero period is ending soon on {{approvedEndDate}}.\n\nIf needed, submit a new request in advance.\n\nWarm regards,\nTeam Coaching Studio",
  },
  promotionExpiringSoon: {
    subject: "Promotion ending soon for {{resourceName}}",
    body: "Dear {{recipientName}},\n\nYour promotion for {{resourceType}} \"{{resourceName}}\" is ending on {{promotionEndDate}}.\n\nIf you want continued visibility, submit a new promotion request in advance.\n\nWarm regards,\nTeam Coaching Studio",
  },
  listingExpiringSoon: {
    subject: "Listing period ending soon for {{resourceName}}",
    body: "Dear {{recipientName}},\n\nYour approved listing period for {{resourceType}} \"{{resourceName}}\" is ending on {{listingEndDate}}.\n\nSubmit a new listing request in advance to avoid interruption.\n\nWarm regards,\nTeam Coaching Studio",
  },
};

const DEFAULT_BOT_HERO_REMINDER_WINDOWS_DAYS = [3, 1] as const;
const DEFAULT_PROMOTION_REMINDER_WINDOWS_DAYS = [3, 1] as const;
const DEFAULT_LISTING_REMINDER_WINDOWS_DAYS = [3, 1] as const;
const DISPATCH_MARKERS_COLLECTION = "notificationDispatchMarkers";

function normalize(value: unknown): string {
  return String(value ?? "").trim();
}

function normalizeEmail(value: unknown): string {
  return normalize(value).toLowerCase();
}

function renderTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, key: string) => vars[key] ?? "");
}

function formatDateOnly(date: Date): string {
  const year = date.getUTCFullYear();
  const month = `${date.getUTCMonth() + 1}`.padStart(2, "0");
  const day = `${date.getUTCDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseDateOnly(dateText: string): Date | null {
  const trimmed = dateText.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return null;
  }

  const [yearText, monthText, dayText] = trimmed.split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return null;
  }

  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed;
}

function parseDateValue(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  if (typeof value === "string") {
    const fromDateOnly = parseDateOnly(value);
    if (fromDateOnly) {
      return fromDateOnly;
    }

    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  if (value && typeof value === "object" && "toDate" in value) {
    const candidate = value as {toDate?: unknown};
    if (typeof candidate.toDate === "function") {
      const parsed = candidate.toDate() as Date;
      return parsed instanceof Date && !Number.isNaN(parsed.getTime()) ? parsed : null;
    }
  }

  return null;
}

function addDurationFrom(startDate: Date, durationValue: number, durationUnit: string): Date {
  const safeValue = Math.max(0, Math.floor(durationValue));
  const endDate = new Date(startDate.getTime());

  if (durationUnit === "days") {
    endDate.setUTCDate(endDate.getUTCDate() + safeValue);
    return endDate;
  }

  if (durationUnit === "weeks") {
    endDate.setUTCDate(endDate.getUTCDate() + safeValue * 7);
    return endDate;
  }

  if (durationUnit === "months") {
    endDate.setUTCMonth(endDate.getUTCMonth() + safeValue);
    return endDate;
  }

  endDate.setUTCDate(endDate.getUTCDate() + safeValue);
  return endDate;
}

function normalizeReminderWindowValues(raw: unknown, fallback: readonly number[]): number[] {
  if (!Array.isArray(raw)) {
    return [...fallback];
  }

  const normalized = Array.from(
    new Set(
      raw
        .map((value) => Number(value))
        .filter((value) => Number.isInteger(value) && value > 0)
        .map((value) => Math.floor(value)),
    ),
  ).sort((a, b) => b - a);

  return normalized.length > 0 ? normalized : [...fallback];
}

function daysUntilDate(args: {today: Date; targetDate: Date}): number {
  const todayUtc = Date.UTC(
    args.today.getUTCFullYear(),
    args.today.getUTCMonth(),
    args.today.getUTCDate(),
  );
  const targetUtc = Date.UTC(
    args.targetDate.getUTCFullYear(),
    args.targetDate.getUTCMonth(),
    args.targetDate.getUTCDate(),
  );
  const diffMs = targetUtc - todayUtc;
  return Math.floor(diffMs / (24 * 60 * 60 * 1000));
}

async function resolveNotificationRecipient(args: {
  userId: string;
  tenantId: string;
  fallbackName: string;
}): Promise<NotificationRecipient | null> {
  const normalizedUserId = normalize(args.userId);
  if (!normalizedUserId) {
    return null;
  }

  // users.id is a uuid column; non-uuid ids would make Postgres reject the lookup.
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(normalizedUserId);
  const directSnap = isUuid ? await adminDb.getDoc(doc({}, "users", normalizedUserId)) : null;
  if (directSnap?.exists()) {
    const directData = directSnap.data() as Record<string, unknown>;
    if (normalize(directData.tenantId) === args.tenantId) {
      const email = normalizeEmail(directData.email);
      if (email) {
        return {
          userId: normalize(directData.userId) || normalize(directData.uid) || directSnap.id,
          name: normalize(directData.fullName) || normalize(directData.name) || args.fallbackName,
          email,
        };
      }
    }
  }

  const byUserIdSnap = await adminDb.getDocs(query(collection({}, "users"), where("userId", "==", normalizedUserId), limit(1)));
  if (!byUserIdSnap.empty) {
    const row = byUserIdSnap.docs[0];
    const data = row.data() as Record<string, unknown>;
    if (normalize(data.tenantId) === args.tenantId) {
      const email = normalizeEmail(data.email);
      if (email) {
        return {
          userId: normalize(data.userId) || normalize(data.uid) || row.id,
          name: normalize(data.fullName) || normalize(data.name) || args.fallbackName,
          email,
        };
      }
    }
  }

  const byUidSnap = !isUuid ? null : await adminDb.getDocs(query(collection({}, "users"), where("uid", "==", normalizedUserId), limit(1)));
  if (byUidSnap && !byUidSnap.empty) {
    const row = byUidSnap.docs[0];
    const data = row.data() as Record<string, unknown>;
    if (normalize(data.tenantId) === args.tenantId) {
      const email = normalizeEmail(data.email);
      if (email) {
        return {
          userId: normalize(data.userId) || normalize(data.uid) || row.id,
          name: normalize(data.fullName) || normalize(data.name) || args.fallbackName,
          email,
        };
      }
    }
  }

  return null;
}

async function getTenantNotificationTemplate(args: {
  tenantDoc: DocumentSnapshot;
  notificationType: NotificationCategory;
}): Promise<NotificationTemplate> {
  const tenantData = (args.tenantDoc.data() as Record<string, unknown> | undefined) ?? {};
  const notificationSettings = (tenantData.notificationSettings ?? {}) as Record<string, unknown>;
  const templates = (notificationSettings.templates ?? {}) as Record<string, unknown>;
  const candidate = (templates[args.notificationType] ?? {}) as Record<string, unknown>;

  const defaultTemplate = DEFAULT_NOTIFICATION_TEMPLATES[args.notificationType];
  const subject = normalize(candidate.subject) || defaultTemplate.subject;
  const body = normalize(candidate.body) || defaultTemplate.body;
  return {subject, body};
}

async function logNotificationEvent(args: {
  tenantId: string;
  notificationType: NotificationCategory;
  recipientEmail: string;
  recipientName: string;
  status: "sent" | "blocked" | "failed";
  reason: string;
  providerMessageId?: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    await adminDb.addDoc(collection({}, "notificationLogs"), {
      tenantId: args.tenantId,
      notificationType: args.notificationType,
      recipientEmail: args.recipientEmail,
      recipientName: args.recipientName,
      status: args.status,
      reason: args.reason,
      providerMessageId: args.providerMessageId ?? "",
      metadata: args.metadata ?? {},
      createdAt: serverTimestamp(),
    });
  } catch {
    // Notification logging is best-effort.
  }
}

async function sendNotificationEmail(args: {
  tenantId: string;
  notificationType: NotificationCategory;
  recipientEmail: string;
  recipientName: string;
  templateVariables: Record<string, string>;
  metadata?: Record<string, unknown>;
}): Promise<SendResult> {
  const tenantId = normalize(args.tenantId);
  const recipientEmail = normalizeEmail(args.recipientEmail);
  if (!tenantId || !recipientEmail) {
    return {success: false, message: "tenantId and recipientEmail are required."};
  }

  const tenantDoc = await adminDb.getDoc(doc({}, "tenants", tenantId));
  if (!tenantDoc.exists()) {
    return {success: false, message: "Tenant not found."};
  }

  const tenantData = tenantDoc.data() as Record<string, unknown>;
  const toggles = ((tenantData.notificationSettings as Record<string, unknown> | undefined)?.toggles ?? {}) as Record<string, unknown>;
  const toggleValue = toggles[args.notificationType];
  const enabled = typeof toggleValue === "boolean" ? toggleValue : true;
  if (!enabled) {
    await logNotificationEvent({
      tenantId,
      notificationType: args.notificationType,
      recipientEmail,
      recipientName: args.recipientName,
      status: "blocked",
      reason: "Notification toggle disabled.",
      metadata: args.metadata,
    });
    return {success: true, skipped: true, message: "Notification toggle disabled."};
  }

  const mailConfig = (tenantData.mailConfig ?? {}) as Record<string, unknown>;
  if (mailConfig.enabled !== true) {
    await logNotificationEvent({
      tenantId,
      notificationType: args.notificationType,
      recipientEmail,
      recipientName: args.recipientName,
      status: "blocked",
      reason: "Tenant mail sending is disabled.",
      metadata: args.metadata,
    });
    return {success: true, skipped: true, message: "Tenant mail sending is disabled."};
  }

  const fromEmail = normalize(mailConfig.fromEmail);
  const fromName = normalize(mailConfig.fromName);
  if (!fromEmail || !fromName) {
    await logNotificationEvent({
      tenantId,
      notificationType: args.notificationType,
      recipientEmail,
      recipientName: args.recipientName,
      status: "failed",
      reason: "Tenant mail fromEmail/fromName is missing.",
      metadata: args.metadata,
    });
    return {success: false, message: "Tenant mail sender is not configured."};
  }

  const template = await getTenantNotificationTemplate({
    tenantDoc,
    notificationType: args.notificationType,
  });

  const subject = renderTemplate(template.subject, {
    recipientName: args.recipientName || "User",
    tenantName: tenantId,
    ...args.templateVariables,
  });
  const body = renderTemplate(template.body, {
    recipientName: args.recipientName || "User",
    tenantName: tenantId,
    ...args.templateVariables,
  });

  const apiKey = normalize(process.env.RESEND_API_KEY);
  if (!apiKey) {
    await logNotificationEvent({
      tenantId,
      notificationType: args.notificationType,
      recipientEmail,
      recipientName: args.recipientName,
      status: "failed",
      reason: "RESEND_API_KEY is not configured.",
      metadata: args.metadata,
    });
    return {success: false, message: "RESEND_API_KEY is not configured."};
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: `${fromName} <${fromEmail}>`,
      to: [recipientEmail],
      subject,
      text: body,
    }),
  });

  let providerMessageId = "";
  let providerError = "";
  try {
    const payload = (await response.json()) as Record<string, unknown>;
    providerMessageId = normalize(payload.id);
    providerError = normalize(payload.message);
  } catch {
    providerError = "Unable to parse mail provider response.";
  }

  if (!response.ok) {
    const message = providerError || `Mail provider returned HTTP ${response.status}.`;
    await logNotificationEvent({
      tenantId,
      notificationType: args.notificationType,
      recipientEmail,
      recipientName: args.recipientName,
      status: "failed",
      reason: message,
      metadata: args.metadata,
    });
    return {success: false, message};
  }

  await logNotificationEvent({
    tenantId,
    notificationType: args.notificationType,
    recipientEmail,
    recipientName: args.recipientName,
    status: "sent",
    reason: "Sent via scheduled notification runner.",
    providerMessageId,
    metadata: args.metadata,
  });

  return {
    success: true,
    message: "Notification sent.",
    providerMessageId: providerMessageId || undefined,
  };
}

async function getTenantReminderWindows(args: {
  tenantId: string;
  notificationType: NotificationCategory;
  cache: Map<string, Record<string, unknown>>;
}): Promise<number[]> {
  const fallbackByType: Record<NotificationCategory, readonly number[]> = {
    botHeroExpiringSoon: DEFAULT_BOT_HERO_REMINDER_WINDOWS_DAYS,
    promotionExpiringSoon: DEFAULT_PROMOTION_REMINDER_WINDOWS_DAYS,
    listingExpiringSoon: DEFAULT_LISTING_REMINDER_WINDOWS_DAYS,
  };
  const fallback = fallbackByType[args.notificationType];

  let notificationSettings = args.cache.get(args.tenantId);
  if (!notificationSettings) {
    const tenantSnap = await adminDb.getDoc(doc({}, "tenants", args.tenantId));
    notificationSettings = ((tenantSnap.data() as Record<string, unknown> | undefined)?.notificationSettings ?? {}) as Record<string, unknown>;
    args.cache.set(args.tenantId, notificationSettings);
  }

  const reminderDays = (notificationSettings.reminderDays ?? {}) as Record<string, unknown>;
  return normalizeReminderWindowValues(reminderDays[args.notificationType], fallback);
}


function buildDispatchMarkerId(args: {
  notificationType: NotificationCategory;
  entityId: string;
  windowDays: number;
  endDate: string;
}): string {
  const safeEndDate = args.endDate.replace(/[^0-9-]/g, "");
  return `${args.notificationType}:${args.entityId}:${args.windowDays}:${safeEndDate}`;
}

async function runBotHeroExpiringSoonJob(today: Date): Promise<JobRunResult> {
  const result: JobRunResult = {
    key: "bot-hero-expiring-soon",
    processed: 0,
    sent: 0,
    skipped: 0,
    failed: 0,
  };
  const tenantReminderWindowCache = new Map<string, Record<string, unknown>>();

  const requestSnap = await adminDb.getDocs(query(collection({}, "botHeroRequests"), where("status", "==", "approved")));

  for (const row of requestSnap.docs) {
    result.processed += 1;
    const data = row.data() as Record<string, unknown>;
    const tenantId = normalize(data.tenantId);
    const professionalId = normalize(data.professionalId);
    const professionalName = normalize(data.professionalName) || "User";
    const approvedEndDate = normalize(data.approvedEndDate);
    if (!tenantId || !professionalId || !approvedEndDate) {
      result.skipped += 1;
      continue;
    }

    const endDate = parseDateOnly(approvedEndDate);
    if (!endDate) {
      result.skipped += 1;
      continue;
    }

    const daysUntilEnd = daysUntilDate({today, targetDate: endDate});
    const reminderWindows = await getTenantReminderWindows({
      tenantId,
      notificationType: "botHeroExpiringSoon",
      cache: tenantReminderWindowCache,
    });
    if (!reminderWindows.includes(daysUntilEnd)) {
      result.skipped += 1;
      continue;
    }

    const markerId = buildDispatchMarkerId({
      notificationType: "botHeroExpiringSoon",
      entityId: row.id,
      windowDays: daysUntilEnd,
      endDate: approvedEndDate,
    });
    const markerRef = doc({}, DISPATCH_MARKERS_COLLECTION, markerId);
    const markerSnap = await adminDb.getDoc(markerRef);
    if (markerSnap.exists()) {
      result.skipped += 1;
      continue;
    }

    const recipient = await resolveNotificationRecipient({
      userId: professionalId,
      tenantId,
      fallbackName: professionalName,
    });
    if (!recipient) {
      result.failed += 1;
      continue;
    }

    const sendResult = await sendNotificationEmail({
      tenantId,
      notificationType: "botHeroExpiringSoon",
      recipientEmail: recipient.email,
      recipientName: recipient.name,
      templateVariables: {
        recipientName: recipient.name,
        approvedEndDate,
        daysRemaining: String(daysUntilEnd),
      },
      metadata: {
        scheduledJobKey: result.key,
        requestId: row.id,
        windowDays: daysUntilEnd,
        approvedEndDate,
      },
    });

    if (!sendResult.success || sendResult.skipped) {
      if (sendResult.skipped) {
        result.skipped += 1;
      } else {
        result.failed += 1;
      }
      continue;
    }

    await adminDb.setDoc(markerRef, {
      notificationType: "botHeroExpiringSoon",
      tenantId,
      requestId: row.id,
      windowDays: daysUntilEnd,
      approvedEndDate,
      recipientEmail: recipient.email,
      recipientName: recipient.name,
      providerMessageId: sendResult.providerMessageId ?? "",
      dispatchedAt: serverTimestamp(),
      createdAt: serverTimestamp(),
    });

    result.sent += 1;
  }

  return result;
}

function resolveTargetUserId(data: Record<string, unknown>): string {
  return normalize(data.promotionRequestedBy) || normalize(data.updatedBy) || normalize(data.createdBy) || normalize(data.ownerEntityId);
}

async function runPromotionExpiringSoonJob(today: Date): Promise<JobRunResult> {
  const result: JobRunResult = {
    key: "promotion-expiring-soon",
    processed: 0,
    sent: 0,
    skipped: 0,
    failed: 0,
  };
  const tenantReminderWindowCache = new Map<string, Record<string, unknown>>();

  const resources: Array<{collectionName: "programs" | "events" | "assessments"; resourceTypeLabel: string}> = [
    {collectionName: "programs", resourceTypeLabel: "Program"},
    {collectionName: "events", resourceTypeLabel: "Event"},
    {collectionName: "assessments", resourceTypeLabel: "Assessment"},
  ];

  for (const resource of resources) {
    const snap = await adminDb.getDocs(query(collection({}, resource.collectionName), where("promotionStatus", "==", "promoted")));
    for (const row of snap.docs) {
      result.processed += 1;
      const data = row.data() as Record<string, unknown>;
      const tenantId = normalize(data.tenantId);
      const targetUserId = resolveTargetUserId(data);
      const resourceName = normalize(data.name) || `${resource.resourceTypeLabel} ${row.id}`;
      const endDate = parseDateValue(data.promotionEndsAt);
      if (!tenantId || !targetUserId || !endDate) {
        result.skipped += 1;
        continue;
      }

      const daysUntilEnd = daysUntilDate({today, targetDate: endDate});
      const reminderWindows = await getTenantReminderWindows({
        tenantId,
        notificationType: "promotionExpiringSoon",
        cache: tenantReminderWindowCache,
      });
      if (!reminderWindows.includes(daysUntilEnd)) {
        result.skipped += 1;
        continue;
      }

      const promotionEndDate = formatDateOnly(endDate);
      const markerId = buildDispatchMarkerId({
        notificationType: "promotionExpiringSoon",
        entityId: `${resource.collectionName}:${row.id}`,
        windowDays: daysUntilEnd,
        endDate: promotionEndDate,
      });
      const markerRef = doc({}, DISPATCH_MARKERS_COLLECTION, markerId);
      if ((await adminDb.getDoc(markerRef)).exists()) {
        result.skipped += 1;
        continue;
      }

      const recipient = await resolveNotificationRecipient({
        userId: targetUserId,
        tenantId,
        fallbackName: "User",
      });
      if (!recipient) {
        result.failed += 1;
        continue;
      }

      const sendResult = await sendNotificationEmail({
        tenantId,
        notificationType: "promotionExpiringSoon",
        recipientEmail: recipient.email,
        recipientName: recipient.name,
        templateVariables: {
          recipientName: recipient.name,
          resourceType: resource.resourceTypeLabel,
          resourceName,
          promotionEndDate,
          daysRemaining: String(daysUntilEnd),
        },
        metadata: {
          scheduledJobKey: result.key,
          resourceType: resource.collectionName,
          resourceId: row.id,
          windowDays: daysUntilEnd,
          promotionEndDate,
        },
      });

      if (!sendResult.success || sendResult.skipped) {
        if (sendResult.skipped) {
          result.skipped += 1;
        } else {
          result.failed += 1;
        }
        continue;
      }

      await adminDb.setDoc(markerRef, {
        notificationType: "promotionExpiringSoon",
        tenantId,
        resourceType: resource.collectionName,
        resourceId: row.id,
        windowDays: daysUntilEnd,
        promotionEndDate,
        recipientEmail: recipient.email,
        recipientName: recipient.name,
        providerMessageId: sendResult.providerMessageId ?? "",
        dispatchedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      });

      result.sent += 1;
    }
  }

  return result;
}

type ListingPackageDuration = {
  durationValue: number;
  durationUnit: string;
};

async function runListingExpiringSoonJob(today: Date): Promise<JobRunResult> {
  const result: JobRunResult = {
    key: "listing-expiring-soon",
    processed: 0,
    sent: 0,
    skipped: 0,
    failed: 0,
  };

  const listingPackageCache = new Map<string, ListingPackageDuration | null>();
  const tenantReminderWindowCache = new Map<string, Record<string, unknown>>();
  const resources: Array<{collectionName: "programs" | "events" | "assessments"; resourceTypeLabel: string}> = [
    {collectionName: "programs", resourceTypeLabel: "Program"},
    {collectionName: "events", resourceTypeLabel: "Event"},
    {collectionName: "assessments", resourceTypeLabel: "Assessment"},
  ];

  for (const resource of resources) {
    const snap = await adminDb.getDocs(query(collection({}, resource.collectionName), where("listingStatus", "==", "approved")));
    for (const row of snap.docs) {
      result.processed += 1;
      const data = row.data() as Record<string, unknown>;
      const tenantId = normalize(data.tenantId);
      const targetUserId = normalize(data.updatedBy) || normalize(data.createdBy) || normalize(data.ownerEntityId);
      const listingPackageId = normalize(data.listingPackageId);
      const publishedAt = parseDateValue(data.publishedAt);
      const resourceName = normalize(data.name) || `${resource.resourceTypeLabel} ${row.id}`;
      if (!tenantId || !targetUserId || !listingPackageId || !publishedAt) {
        result.skipped += 1;
        continue;
      }

      if (!listingPackageCache.has(listingPackageId)) {
        const pkgSnap = await adminDb.getDoc(doc({}, "listingPackages", listingPackageId));
        if (!pkgSnap.exists()) {
          listingPackageCache.set(listingPackageId, null);
        } else {
          const pkg = pkgSnap.data() as Record<string, unknown>;
          const durationValue = Math.max(0, Math.floor(Number(pkg.durationValue ?? 0)));
          const durationUnit = normalize(pkg.durationUnit) || "days";
          listingPackageCache.set(listingPackageId, {durationValue, durationUnit});
        }
      }

      const listingPackage = listingPackageCache.get(listingPackageId);
      if (!listingPackage || listingPackage.durationValue <= 0) {
        result.skipped += 1;
        continue;
      }

      const listingEndDateObj = addDurationFrom(publishedAt, listingPackage.durationValue, listingPackage.durationUnit);
      const daysUntilEnd = daysUntilDate({today, targetDate: listingEndDateObj});
      const reminderWindows = await getTenantReminderWindows({
        tenantId,
        notificationType: "listingExpiringSoon",
        cache: tenantReminderWindowCache,
      });
      if (!reminderWindows.includes(daysUntilEnd)) {
        result.skipped += 1;
        continue;
      }

      const listingEndDate = formatDateOnly(listingEndDateObj);
      const markerId = buildDispatchMarkerId({
        notificationType: "listingExpiringSoon",
        entityId: `${resource.collectionName}:${row.id}`,
        windowDays: daysUntilEnd,
        endDate: listingEndDate,
      });
      const markerRef = doc({}, DISPATCH_MARKERS_COLLECTION, markerId);
      if ((await adminDb.getDoc(markerRef)).exists()) {
        result.skipped += 1;
        continue;
      }

      const recipient = await resolveNotificationRecipient({
        userId: targetUserId,
        tenantId,
        fallbackName: "User",
      });
      if (!recipient) {
        result.failed += 1;
        continue;
      }

      const sendResult = await sendNotificationEmail({
        tenantId,
        notificationType: "listingExpiringSoon",
        recipientEmail: recipient.email,
        recipientName: recipient.name,
        templateVariables: {
          recipientName: recipient.name,
          resourceType: resource.resourceTypeLabel,
          resourceName,
          listingEndDate,
          daysRemaining: String(daysUntilEnd),
        },
        metadata: {
          scheduledJobKey: result.key,
          resourceType: resource.collectionName,
          resourceId: row.id,
          windowDays: daysUntilEnd,
          listingEndDate,
        },
      });

      if (!sendResult.success || sendResult.skipped) {
        if (sendResult.skipped) {
          result.skipped += 1;
        } else {
          result.failed += 1;
        }
        continue;
      }

      await adminDb.setDoc(markerRef, {
        notificationType: "listingExpiringSoon",
        tenantId,
        resourceType: resource.collectionName,
        resourceId: row.id,
        windowDays: daysUntilEnd,
        listingEndDate,
        recipientEmail: recipient.email,
        recipientName: recipient.name,
        providerMessageId: sendResult.providerMessageId ?? "",
        dispatchedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      });

      result.sent += 1;
    }
  }

  return result;
}

export type ScheduledNotificationsSummary = {
  todayDate: string;
  durationMs: number;
  summary: { processed: number; sent: number; skipped: number; failed: number };
  jobs: JobRunResult[];
};

export async function runScheduledNotifications(): Promise<ScheduledNotificationsSummary> {
  const today = new Date();
  const startedAt = Date.now();

  const jobs = [
    () => runBotHeroExpiringSoonJob(today),
    () => runPromotionExpiringSoonJob(today),
    () => runListingExpiringSoonJob(today),
  ];

  const results: JobRunResult[] = [];
  for (const runJob of jobs) {
    try {
      results.push(await runJob());
    } catch (error) {
      console.error("Scheduled notification job failed", error);
      results.push({
        key: "unknown",
        processed: 0,
        sent: 0,
        skipped: 0,
        failed: 1,
        message: error instanceof Error ? error.message : "Unknown job error.",
      });
    }
  }

  const summary = results.reduce(
    (acc, row) => ({
      processed: acc.processed + row.processed,
      sent: acc.sent + row.sent,
      skipped: acc.skipped + row.skipped,
      failed: acc.failed + row.failed,
    }),
    { processed: 0, sent: 0, skipped: 0, failed: 0 },
  );

  return { todayDate: formatDateOnly(today), durationMs: Date.now() - startedAt, summary, jobs: results };
}
