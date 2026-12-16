import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  where,
} from "@/lib/db/firestore";
import { db } from "@/services/firebase";
import { auth } from "@/lib/auth/client";
import { sendNotificationEmail } from "@/services/notification.service";
import {
  getUserById,
  listManagedUsersForCompany,
  listManagedUsersForProfessional,
  listProfessionalsForCoachDropdown,
  type ManagedUserRecord,
} from "@/services/manage-users.service";
import {
  MIN_COHORT_MEMBER_COUNT,
  type CohortAssignmentPayload,
  type CohortCreatorRole,
  type CohortDetail,
  type CohortListItem,
  type CohortMemberRecord,
  type CohortMemberUser,
  type CohortRecord,
  type CohortStatus,
  type NewCohortIndividualInput,
  type SaveCohortInput,
} from "@/types/cohort";

type UserDocData = Record<string, unknown>;

function toStringValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function normalizePhone(value: string): string {
  const trimmed = value.trim();
  const digits = trimmed.replace(/\D/g, "");

  if (!digits) {
    return "";
  }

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

function mapCohort(id: string, data: Record<string, unknown>): CohortRecord {
  return {
    id,
    tenantId: toStringValue(data.tenantId),
    companyId: toStringValue(data.companyId),
    name: toStringValue(data.name),
    professionalId: toStringValue(data.professionalId) || null,
    status: (toStringValue(data.status) || "inactive") as CohortStatus,
    memberCount: typeof data.memberCount === "number" ? data.memberCount : 0,
    createdByUserId: toStringValue(data.createdByUserId),
    createdByRole: (toStringValue(data.createdByRole) || "company") as CohortCreatorRole,
    createdAt: data.createdAt as CohortRecord["createdAt"],
    updatedAt: data.updatedAt as CohortRecord["updatedAt"],
  };
}

function mapCohortMember(id: string, data: Record<string, unknown>): CohortMemberRecord {
  return {
    id,
    cohortId: toStringValue(data.cohortId),
    individualUserId: toStringValue(data.individualUserId),
    addedByUserId: toStringValue(data.addedByUserId),
    addedAt: data.addedAt as CohortMemberRecord["addedAt"],
  };
}

function mapUserToCohortMember(id: string, data: UserDocData): CohortMemberUser {
  const firstName = toStringValue(data.firstName);
  const lastName = toStringValue(data.lastName);
  const fullName =
    toStringValue(data.fullName || data.name) || `${firstName} ${lastName}`.trim();

  return {
    id,
    userId: toStringValue(data.userId || data.uid || id),
    firstName,
    lastName,
    fullName,
    email: normalizeEmail(toStringValue(data.email)),
    phoneE164: normalizePhone(toStringValue(data.phoneE164 || data.phone)),
  };
}

function dedupeStrings(values: string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));
}

async function findTenantIndividuals(
  tenantId: string,
  contacts: Array<{ email: string; phoneE164: string }>,
): Promise<ManagedUserRecord[]> {
  const emails = dedupeStrings(contacts.map((contact) => normalizeEmail(contact.email)));
  const phones = dedupeStrings(contacts.map((contact) => normalizePhone(contact.phoneE164)));
  const snapshots = await Promise.all([
    ...emails.map((email) => getDocs(query(collection(db, "users"), where("email", "==", email)))),
    ...phones.map((phone) => getDocs(query(collection(db, "users"), where("phoneE164", "==", phone)))),
  ]);
  const candidates = new Set<string>();
  for (const snapshot of snapshots) {
    for (const row of snapshot.docs) {
      candidates.add(row.id);
    }
  }
  const resolved = await Promise.all(Array.from(candidates, async (id) => {
    const user = await getUserById(id, tenantId);
    if (!user || user.userType !== "individual" || user.status !== "active" || user.tenantId !== tenantId) {
      return null;
    }
    return user as ManagedUserRecord;
  }));
  return resolved.filter((entry): entry is ManagedUserRecord => entry !== null);
}

async function resolveNewIndividuals(args: {
  tenantId: string;
  creatorUserId: string;
  creatorRole: CohortCreatorRole;
  companyId: string;
  professionalId?: string | null;
  pending: NewCohortIndividualInput[];
}): Promise<{
  existingUserIds: string[];
  existingInvitationIds: string[];
  toCreateInvitations: Array<{ id: string; payload: Record<string, unknown> }>;
}> {
  if (args.pending.length === 0) {
    return { existingUserIds: [], existingInvitationIds: [], toCreateInvitations: [] };
  }

  const tenantUsers = await findTenantIndividuals(args.tenantId, args.pending);
  const pendingInvitationsSnap = await getDocs(
    query(
      collection(db, "invitations"),
      where("tenantId", "==", args.tenantId),
      where("status", "==", "pending")
    )
  );
  const pendingInvitations = pendingInvitationsSnap.docs.map((row) => ({
    id: row.id,
    data: row.data() as Record<string, unknown>,
  }));

  const existingUserIds: string[] = [];
  const existingInvitationIds: string[] = [];
  const toCreateInvitations: Array<{ id: string; payload: Record<string, unknown> }> = [];

  for (const entry of args.pending) {
    const email = normalizeEmail(entry.email);
    const phoneE164 = normalizePhone(entry.phoneE164);

    if (!email || !phoneE164) {
      continue;
    }

    const matchedUser = tenantUsers.find(
      (user) =>
        normalizeEmail(user.email) === email || normalizePhone(user.phoneE164) === phoneE164
    );

    if (matchedUser) {
      existingUserIds.push(matchedUser.id);
      continue;
    }

    const matchedInvitation = pendingInvitations.find((inv) => {
      const invType = toStringValue(inv.data.userType);
      if (invType !== "individual") return false;
      const invEmail = toStringValue(inv.data.email).toLowerCase();
      const invPhone = toStringValue(inv.data.phoneE164 || inv.data.phone);
      return invEmail === email || invPhone === phoneE164;
    });

    if (matchedInvitation) {
      existingInvitationIds.push(matchedInvitation.id);
      continue;
    }

    const invitationRef = doc(collection(db, "invitations"));
    const fullName = `${entry.firstName.trim()} ${entry.lastName.trim()}`.trim();

    toCreateInvitations.push({
      id: invitationRef.id,
      payload: {
        tenantId: args.tenantId,
        userType: "individual",
        role: "individual",
        status: "pending",
        firstName: entry.firstName.trim(),
        lastName: entry.lastName.trim(),
        fullName,
        email,
        phoneE164,
        phone: phoneE164,
        associatedCompanyId: args.companyId,
        associatedProfessionalId: args.professionalId || null,
        companyName: "",
        createdByUserId: args.creatorUserId,
        createdByRole: args.creatorRole,
        claimedUid: null,
        claimedUserId: null,
        claimedAt: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  return {
    existingUserIds: dedupeStrings(existingUserIds),
    existingInvitationIds: dedupeStrings(existingInvitationIds),
    toCreateInvitations,
  };
}

export async function listIndividualsForCohortScope(args: {
  role: CohortCreatorRole;
  tenantId: string;
  companyId?: string;
  professionalId?: string;
}): Promise<ManagedUserRecord[]> {
  if (args.role === "company") {
    if (!args.companyId) {
      return [];
    }

    return listManagedUsersForCompany({
      tenantId: args.tenantId,
      companyId: args.companyId,
    }).then((rows) => rows.filter((row) => row.userType === "individual" && row.status === "active"));
  }

  if (!args.professionalId) {
    return [];
  }

  return listManagedUsersForProfessional({
    tenantId: args.tenantId,
    professionalId: args.professionalId,
  }).then((rows) => rows.filter((row) => row.userType === "individual" && row.status === "active"));
}

export async function searchIndividualsForCohort(args: {
  role: CohortCreatorRole;
  tenantId: string;
  companyId?: string;
  professionalId?: string;
  searchTerm: string;
}): Promise<ManagedUserRecord[]> {
  const normalized = args.searchTerm.trim().toLowerCase();
  const normalizedPhone = normalizePhone(normalized);

  if (!normalized) {
    return [];
  }

  const scopeUsers = await listIndividualsForCohortScope(args);

  const scopedMatches = scopeUsers.filter(
    (user) => user.email === normalized || normalizePhone(user.phoneE164) === normalizedPhone
  );

  if (scopedMatches.length > 0 || args.role !== "professional") {
    return scopedMatches;
  }

  // Fallback for professional search: include active tenant individuals in same company scope
  // so existing users remain discoverable even before explicit professional back-association.
  const tenantUsers = await findTenantIndividuals(args.tenantId, [{ email: normalized, phoneE164: normalizedPhone }]);
  const fallbackMatches = tenantUsers
    .filter((user) => !args.companyId || user.associatedCompanyId === args.companyId)
    .filter((user) => normalizeEmail(user.email) === normalized || normalizePhone(user.phoneE164) === normalizedPhone);

  return fallbackMatches;
}

export async function listProfessionalsForCohortScope(args: {
  tenantId: string;
  companyId: string;
}): Promise<ManagedUserRecord[]> {
  return listProfessionalsForCoachDropdown(args);
}

export async function listCohortsForScope(args: {
  role: CohortCreatorRole;
  tenantId: string;
  actorUserId: string;
  status?: CohortStatus;
}): Promise<CohortListItem[]> {
  const snap = await getDocs(query(collection(db, "cohorts"), where("tenantId", "==", args.tenantId)));

  const rows = snap.docs.map((entry) => mapCohort(entry.id, entry.data() as Record<string, unknown>));

  const scoped = rows.filter((cohort) => {
    if (args.role === "company") {
      return cohort.companyId === args.actorUserId;
    }

    return cohort.professionalId === args.actorUserId;
  });

  const statusFiltered = args.status ? scoped.filter((cohort) => cohort.status === args.status) : scoped;

  const professionalIds = dedupeStrings(
    statusFiltered.map((cohort) => cohort.professionalId || "")
  );

  const professionalNames = new Map<string, string>();

  await Promise.all(
    professionalIds.map(async (professionalId) => {
      const userSnap = await getDoc(doc(db, "users", professionalId));
      if (!userSnap.exists()) {
        return;
      }

      const data = userSnap.data() as UserDocData;
      const fullName =
        toStringValue(data.fullName || data.name) ||
        `${toStringValue(data.firstName)} ${toStringValue(data.lastName)}`.trim();
      professionalNames.set(professionalId, fullName || "Professional");
    })
  );

  return statusFiltered
    .map((cohort) => ({
      ...cohort,
      professionalName: cohort.professionalId ? professionalNames.get(cohort.professionalId) : undefined,
    }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

export async function getCohortDetail(cohortId: string): Promise<CohortDetail | null> {
  const cohortSnap = await getDoc(doc(db, "cohorts", cohortId));
  if (!cohortSnap.exists()) {
    return null;
  }

  const cohort = mapCohort(cohortSnap.id, cohortSnap.data() as Record<string, unknown>);
  const memberSnap = await getDocs(query(collection(db, "cohortMembers"), where("cohortId", "==", cohortId)));
  const memberRows = memberSnap.docs.map((entry) => mapCohortMember(entry.id, entry.data() as Record<string, unknown>));

  const users = await Promise.all(
    memberRows.map(async (member) => {
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(member.individualUserId)) {
        const userSnap = await getDoc(doc(db, "users", member.individualUserId));
        if (userSnap.exists()) {
          return mapUserToCohortMember(userSnap.id, userSnap.data() as UserDocData);
        }
      }
      const invitation = await getDoc(doc(db, "invitations", member.individualUserId));
      const data = invitation.data();
      if (!invitation.exists() || data?.tenantId !== cohort.tenantId || data?.status !== "pending") return null;
      return { ...mapUserToCohortMember(invitation.id, data as UserDocData), isPending: true };
    })
  );

  const members = users.filter(Boolean) as CohortMemberUser[];
  const professionalName = cohort.professionalId
    ? (() => {
        const match = users.find((entry) => entry?.userId === cohort.professionalId);
        return match?.fullName;
      })()
    : undefined;

  return {
    ...cohort,
    professionalName,
    members,
  };
}

export async function saveCohort(args: SaveCohortInput): Promise<CohortDetail> {
  const cohortName = args.name.trim();
  if (!cohortName) {
    throw new Error("Cohort name is required.");
  }

  const companyId = args.creatorRole === "company" ? args.creatorUserId : (args.creatorCompanyId ?? "");
  if (!companyId) {
    throw new Error("Unable to resolve company scope for cohort.");
  }

  const requestedProfessionalId =
    args.creatorRole === "professional"
      ? args.creatorUserId
      : (args.professionalId?.trim() || null);

  let resolvedProfessionalId: string | null = null;
  if (requestedProfessionalId) {
    const professional = await getUserById(requestedProfessionalId, args.tenantId);
    if (!professional) {
      throw new Error("Selected Professional could not be resolved.");
    }

    if (professional.userType !== "professional") {
      throw new Error("Selected user is not a Professional.");
    }

    if (professional.status !== "active") {
      throw new Error("Selected Professional is inactive.");
    }

    if (professional.tenantId !== args.tenantId) {
      throw new Error("Selected Professional belongs to a different tenant.");
    }

    if (args.creatorRole === "company" && professional.associatedCompanyId !== companyId) {
      throw new Error("Selected Professional does not belong to your company scope.");
    }

    // Use canonical user document id for cohort association storage.
    resolvedProfessionalId = professional.id;
  }

  const normalizedExistingIds = dedupeStrings(args.existingIndividualIds);

  const pending = await resolveNewIndividuals({
    tenantId: args.tenantId,
    creatorUserId: args.creatorUserId,
    creatorRole: args.creatorRole,
    companyId,
    professionalId: resolvedProfessionalId,
    pending: args.newIndividuals,
  });

  const allMemberIds = dedupeStrings([
    ...normalizedExistingIds,
    ...pending.existingUserIds,
    ...pending.existingInvitationIds,
    ...pending.toCreateInvitations.map((entry) => entry.id),
  ]);

  if (allMemberIds.length < MIN_COHORT_MEMBER_COUNT) {
    throw new Error(`A cohort must include at least ${MIN_COHORT_MEMBER_COUNT} Individuals.`);
  }

  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error("You must be signed in.");
  const token = await currentUser.getIdToken();
  const response = await fetch("/api/cohorts/save-scoped", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      tenantId: args.tenantId, cohortId: args.cohortId, name: cohortName,
      professionalId: resolvedProfessionalId, memberIds: allMemberIds,
      newInvitations: pending.toCreateInvitations.map((entry) => ({
        id: entry.id, firstName: entry.payload.firstName, lastName: entry.payload.lastName,
        email: entry.payload.email, phoneE164: entry.payload.phoneE164,
      })),
    }),
  });
  const result = await response.json() as { cohortId?: unknown; previousMemberIds?: unknown; error?: unknown };
  if (!response.ok || typeof result.cohortId !== "string" || !Array.isArray(result.previousMemberIds)) {
    throw new Error(typeof result.error === "string" ? result.error : "Could not save this cohort.");
  }
  const cohortId = result.cohortId;
  const previousMemberIds = result.previousMemberIds.filter((id): id is string => typeof id === "string");

  const previousSet = new Set(dedupeStrings(previousMemberIds));
  const currentSet = new Set(allMemberIds);
  const addedMemberIds = allMemberIds.filter((memberId) => !previousSet.has(memberId));
  const removedMemberIds = Array.from(previousSet).filter((memberId) => !currentSet.has(memberId));

  if (addedMemberIds.length > 0 || removedMemberIds.length > 0) {
    try {
      const recipientIds = dedupeStrings([resolvedProfessionalId ?? "", ...removedMemberIds])
        .filter((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id));
      const recipients = await Promise.all(recipientIds.map((id) => getUserById(id, args.tenantId)));
      const userById = new Map(recipients.filter((user) => user !== null).map((user) => [user.id, user]));

      await Promise.all([
        ...(addedMemberIds.length > 0 && resolvedProfessionalId
          ? [
              (async () => {
                const coach = userById.get(resolvedProfessionalId);
                const recipientEmail = coach?.email?.trim().toLowerCase() ?? "";
                if (!recipientEmail) {
                  return;
                }

                await sendNotificationEmail({
                  tenantId: args.tenantId,
                  notificationType: "cohortMemberAdded",
                  recipientEmail,
                  recipientName: coach?.fullName || "User",
                  templateVariables: {
                    recipientName: coach?.fullName || "User",
                    cohortName,
                  },
                  metadata: {
                    cohortId,
                    professionalId: resolvedProfessionalId,
                    addedMemberCount: addedMemberIds.length,
                  },
                });
              })(),
            ]
          : []),
        ...removedMemberIds.map(async (memberId) => {
          const user = userById.get(memberId);
          const recipientEmail = user?.email?.trim().toLowerCase() ?? "";
          if (!recipientEmail) {
            return;
          }

          await sendNotificationEmail({
            tenantId: args.tenantId,
            notificationType: "cohortMemberRemoved",
            recipientEmail,
            recipientName: user?.fullName || "User",
            templateVariables: {
              recipientName: user?.fullName || "User",
              cohortName,
            },
            metadata: {
              cohortId,
              memberId,
            },
          });
        }),
      ]);
    } catch {
      // Cohort save should not fail if notification sending fails.
    }
  }

  const detail = await getCohortDetail(cohortId);
  if (!detail) {
    throw new Error("Cohort saved but could not be loaded.");
  }

  return detail;
}

export async function getCohortAssignmentPayload(args: {
  tenantId: string;
  cohortId: string;
  role: CohortCreatorRole;
  actorUserId: string;
}): Promise<CohortAssignmentPayload> {
  const detail = await getCohortDetail(args.cohortId);

  if (!detail) {
    throw new Error("Cohort not found.");
  }

  if (detail.tenantId !== args.tenantId) {
    throw new Error("Cohort does not belong to this tenant.");
  }

  if (args.role === "company" && detail.companyId !== args.actorUserId) {
    throw new Error("You do not have access to this cohort.");
  }

  if (args.role === "professional" && detail.professionalId !== args.actorUserId) {
    throw new Error("You can assign only cohorts associated with you.");
  }

  if (detail.status !== "active") {
    throw new Error("Only active cohorts can be assigned activities.");
  }

  const claimedMembers = detail.members.filter((member) => !member.isPending);
  if (claimedMembers.length < MIN_COHORT_MEMBER_COUNT) {
    throw new Error(`A cohort must include at least ${MIN_COHORT_MEMBER_COUNT} Individuals.`);
  }

  return {
    cohortId: detail.id,
    cohortName: detail.name,
    members: claimedMembers.map((member) => ({
      id: member.id,
      userId: member.userId,
      firstName: member.firstName,
      lastName: member.lastName,
      fullName: member.fullName,
      email: member.email,
      phoneE164: member.phoneE164,
    })),
  };
}
