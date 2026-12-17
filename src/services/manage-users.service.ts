import { db } from "@/services/firebase";
import {
  collection,
  getDoc,
  doc,
  getDocs,
  limit,
  query,
  where,
  type Timestamp,
} from "@/lib/db/firestore";
import { auth } from "@/lib/auth/client";
import type { InvitationDeliveryStatus } from "@/types/invitation";
import { normalizePhoneE164 } from "@/lib/phone";

export type ManageUserRole = "company" | "professional" | "individual";

export type ManagedUserRecord = {
  id: string;
  userId: string;
  uid?: string;
  tenantId: string;
  userType: ManageUserRole;
  status: "active" | "inactive";
  firstName: string;
  lastName: string;
  fullName: string;
  email: string;
  phoneE164: string;
  companyName?: string;
  associatedProfessionalId?: string | null;
  associatedCompanyId?: string;
  associatedCompanyIds?: string[];
  createdByUserId?: string;
  createdByRole?: string;
  isPending?: boolean;
  invitationId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
};

export type ResolvedStudioUser = Omit<ManagedUserRecord, "userType"> & {
  userType: ManageUserRole | "superadmin";
};

export type CreateManagedUserInput = {
  tenantId: string;
  targetUserType: "professional" | "individual";
  firstName: string;
  lastName: string;
  email: string;
  phoneE164: string;
  coachProfessionalId?: string;
};

export type CreateScopedManagedUserResult = {
  operation: "created" | "associated";
  deliveryStatus: InvitationDeliveryStatus;
  user: ManagedUserRecord;
};

export type ScopedPhoneLookupResult = {
  found: boolean;
  user?: ManagedUserRecord;
};

function toStringValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function mapManagedUser(id: string, data: Record<string, unknown>): ManagedUserRecord {
  const firstName = toStringValue(data.firstName);
  const lastName = toStringValue(data.lastName);
  const fullName = toStringValue(data.fullName || `${firstName} ${lastName}`.trim());

  return {
    id,
    userId: toStringValue(data.userId || data.uid || id),
    uid: toStringValue(data.uid) || undefined,
    tenantId: toStringValue(data.tenantId),
    userType:
      toStringValue(data.userType || data.profileType || data.role) === "company"
        ? "company"
        : toStringValue(data.userType || data.profileType || data.role) === "professional"
          ? "professional"
          : "individual",
    status: toStringValue(data.status) === "inactive" ? "inactive" : "active",
    firstName,
    lastName,
    fullName,
    email: toStringValue(data.email),
    phoneE164: toStringValue(data.phoneE164 || data.phone),
    companyName: toStringValue(data.companyName) || undefined,
    associatedProfessionalId: toStringValue(data.associatedProfessionalId) || null,
    associatedCompanyId: toStringValue(data.associatedCompanyId) || undefined,
    associatedCompanyIds: Array.isArray(data.associatedCompanyIds)
      ? (data.associatedCompanyIds as unknown[])
          .map((entry) => toStringValue(entry))
          .filter((entry) => entry.length > 0)
      : undefined,
    createdByUserId: toStringValue(data.createdByUserId) || undefined,
    createdByRole: toStringValue(data.createdByRole) || undefined,
    isPending: data.isPending === true,
    invitationId: toStringValue(data.invitationId) || undefined,
    createdAt: data.createdAt as Timestamp | undefined,
    updatedAt: data.updatedAt as Timestamp | undefined,
  };
}

async function callScopedManagedUserApi<T>(body: Record<string, unknown>): Promise<T> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error("You must be signed in.");
  }

  const idToken = await currentUser.getIdToken();
  const response = await fetch("/api/users/create-scoped", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(body),
  });

  const payload = (await response.json()) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(typeof payload.error === "string" ? payload.error : "Scoped user request failed.");
  }

  return payload as T;
}

export async function getUserById(userId: string, tenantId: string): Promise<ResolvedStudioUser | null> {
  if (!userId.trim() || !tenantId.trim()) return null;
  if (!auth.currentUser) return null;
  if (auth.currentUser.uid !== userId.trim()) {
    const response = await callScopedManagedUserApi<{ user: Record<string, unknown> | null }>({
      action: "identity", tenantId: tenantId.trim(), userId: userId.trim(),
    });
    return response.user ? mapManagedUser(String(response.user.id ?? ""), response.user) : null;
  }
  const directDocSnap = await getDoc(doc(db, "users", userId.trim()));
  if (!directDocSnap.exists()) return null;
  const profile = directDocSnap.data() as Record<string, unknown>;
  if (profile.userType === "superadmin") {
    if (profile.status !== "active" || auth.currentUser?.uid !== directDocSnap.id) return null;
    return {
      ...mapManagedUser(directDocSnap.id, profile),
      userType: "superadmin",
      associatedCompanyId: undefined,
      associatedCompanyIds: undefined,
      associatedProfessionalId: null,
    };
  }
  const memberships = await getDocs(query(
    collection(db, "tenantMemberships"),
    where("userId", "==", directDocSnap.id),
    where("tenantId", "==", tenantId.trim()),
    where("status", "==", "active"),
    limit(1),
  ));
  if (memberships.empty) return null;
  const membership = memberships.docs[0].data() as Record<string, unknown>;
  if (membership.userType !== "company" && membership.userType !== "professional" && membership.userType !== "individual") return null;
  return mapManagedUser(directDocSnap.id, {
    ...profile,
    userId: directDocSnap.id,
    tenantId: membership.tenantId,
    userType: membership.userType,
    status: membership.status,
    associatedCompanyId: membership.associatedCompanyId,
    associatedCompanyIds: membership.associatedCompanyIds,
    associatedProfessionalId: membership.associatedProfessionalId,
    companyName: membership.companyName,
    createdByUserId: membership.createdByUserId,
    createdByRole: membership.createdByRole,
  });
}

export async function listManagedUsersForCompany(args: {
  tenantId: string;
  companyId: string;
}): Promise<ManagedUserRecord[]> {
  return listScopedUsers(args.tenantId, "list", args.companyId);
}

export async function listManagedUsersForProfessional(args: {
  tenantId: string;
  professionalId: string;
}): Promise<ManagedUserRecord[]> {
  return listScopedUsers(args.tenantId, "list", args.professionalId);
}

export async function listProfessionalsForCoachDropdown(args: {
  tenantId: string;
  companyId: string;
}): Promise<ManagedUserRecord[]> {
  return listScopedUsers(args.tenantId, "coaches", args.companyId);
}

async function listScopedUsers(tenantId: string, action: "list" | "coaches", scopeId: string): Promise<ManagedUserRecord[]> {
  const result = await callScopedManagedUserApi<{ users: Record<string, unknown>[] }>({ tenantId, action, scopeId });
  return result.users.map((user) => mapManagedUser(String(user.id ?? ""), user))
    .sort((a, b) => a.fullName.localeCompare(b.fullName));
}

export async function createScopedManagedUser(input: CreateManagedUserInput): Promise<CreateScopedManagedUserResult> {
  const response = await callScopedManagedUserApi<{
    operation: "created" | "associated";
    deliveryStatus?: unknown;
    user: Record<string, unknown>;
  }>({
    action: "create",
    tenantId: input.tenantId,
    targetUserType: input.targetUserType,
    firstName: toStringValue(input.firstName),
    lastName: toStringValue(input.lastName),
    email: normalizeEmail(input.email),
    phoneE164: normalizePhoneE164(input.phoneE164),
    coachProfessionalId: input.coachProfessionalId?.trim() || undefined,
  });

  return {
    operation: response.operation,
    deliveryStatus:
      response.deliveryStatus === "sent" || response.deliveryStatus === "blocked" ||
      response.deliveryStatus === "failed" || response.deliveryStatus === "not_sent"
        ? response.deliveryStatus
        : "unknown",
    user: mapManagedUser(String(response.user.id ?? ""), response.user),
  };
}

export async function createScopedManagedUserForBulk(
  input: CreateManagedUserInput,
): Promise<"created" | "skipped"> {
  const response = await callScopedManagedUserApi<{ operation: string }>({
    action: "create",
    tenantId: input.tenantId,
    targetUserType: input.targetUserType,
    firstName: toStringValue(input.firstName),
    lastName: toStringValue(input.lastName),
    email: normalizeEmail(input.email),
    phoneE164: normalizePhoneE164(input.phoneE164),
    coachProfessionalId: input.coachProfessionalId?.trim() || undefined,
    skipExisting: true,
  });

  if (response.operation === "created" || response.operation === "skipped") {
    return response.operation;
  }
  throw new Error("The bulk user request returned an unexpected result.");
}

export async function lookupScopedIndividualByPhone(input: {
  tenantId: string;
  targetUserType: "professional" | "individual";
  phoneE164: string;
  coachProfessionalId?: string;
}): Promise<ScopedPhoneLookupResult> {
  const response = await callScopedManagedUserApi<{
    found: boolean;
    user?: Record<string, unknown>;
  }>({
    action: "lookup",
    tenantId: input.tenantId,
    targetUserType: input.targetUserType,
    firstName: "",
    lastName: "",
    email: "",
    phoneE164: normalizePhoneE164(input.phoneE164),
    coachProfessionalId: input.coachProfessionalId?.trim() || undefined,
  });

  if (!response.found || !response.user) {
    return { found: false };
  }

  return {
    found: true,
    user: mapManagedUser(String(response.user.id ?? ""), response.user),
  };
}
