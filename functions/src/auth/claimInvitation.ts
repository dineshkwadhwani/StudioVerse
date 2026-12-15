import {FieldValue, getFirestore} from "firebase-admin/firestore";
import {getAuth} from "firebase-admin/auth";
import {HttpsError, onCall} from "firebase-functions/v2/https";
import * as logger from "firebase-functions/logger";

type ClaimResult =
  | {claimed: false; reason: "no-pending-invitation"}
  | {claimed: true; userId: string; user: Record<string, unknown>};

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

export const claimInvitation = onCall({region: "asia-south1"}, async (request): Promise<ClaimResult> => {
  if (!request.auth?.uid) {
    throw new HttpsError("unauthenticated", "Authentication is required.");
  }

  const authUid = request.auth.uid;
  const tokenPhone = (request.auth.token as Record<string, unknown> | undefined)?.phone_number as string | undefined;
  const fallbackPhone = String((request.data as {phoneE164?: unknown})?.phoneE164 ?? "").trim();
  const tenantId = String((request.data as {tenantId?: unknown})?.tenantId ?? "").trim();

  if (!tenantId) {
    throw new HttpsError("invalid-argument", "tenantId is required.");
  }

  const phoneE164 = normalizePhone(tokenPhone || fallbackPhone);
  if (!phoneE164 || phoneE164.length < 8) {
    throw new HttpsError("invalid-argument", "A valid phone number is required.");
  }

  const db = getFirestore();

  const existingUser = await db.collection("users").doc(authUid).get();
  if (existingUser.exists) {
    return {claimed: false, reason: "no-pending-invitation"};
  }

  const invitationsQuery = await db
    .collection("invitations")
    .where("tenantId", "==", tenantId)
    .where("phoneE164", "==", phoneE164)
    .where("status", "==", "pending")
    .orderBy("createdAt", "desc")
    .limit(1)
    .get()
    .catch(async (err) => {
      logger.warn("claimInvitation: ordered query failed, falling back to unordered", err);
      return db
        .collection("invitations")
        .where("tenantId", "==", tenantId)
        .where("phoneE164", "==", phoneE164)
        .where("status", "==", "pending")
        .limit(1)
        .get();
    });

  if (invitationsQuery.empty) {
    return {claimed: false, reason: "no-pending-invitation"};
  }

  const invitationDoc = invitationsQuery.docs[0];
  const invitationId = invitationDoc.id;
  const invitation = invitationDoc.data() as Record<string, unknown>;

  const userRef = db.collection("users").doc(authUid);
  const invitationRef = invitationDoc.ref;

  const userPayload: Record<string, unknown> = {
    userId: authUid,
    uid: authUid,
    tenantId: invitation.tenantId,
    userType: invitation.userType,
    profileType: invitation.userType,
    role: invitation.role ?? invitation.userType,
    status: "active",
    firstName: invitation.firstName ?? "",
    lastName: invitation.lastName ?? "",
    fullName: invitation.fullName ?? "",
    email: invitation.email ?? "",
    phoneE164,
    phone: phoneE164,
    companyName: invitation.companyName ?? "",
    associatedCompanyId: invitation.associatedCompanyId ?? null,
    associatedProfessionalId: invitation.associatedProfessionalId ?? null,
    createdByUserId: invitation.createdByUserId ?? null,
    createdByRole: invitation.createdByRole ?? null,
    invitationId,
    assignmentEligible: true,
    mandatoryProfileCompleted: false,
    profileCompletionPercent: 0,
    lastLoginAt: FieldValue.serverTimestamp(),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  await db.runTransaction(async (tx) => {
    const fresh = await tx.get(invitationRef);
    const freshData = fresh.data() as Record<string, unknown> | undefined;
    if (!fresh.exists || freshData?.status !== "pending") {
      throw new HttpsError("failed-precondition", "Invitation is no longer pending.");
    }

    tx.set(userRef, userPayload, {merge: true});
    tx.update(invitationRef, {
      status: "claimed",
      claimedUid: authUid,
      claimedUserId: authUid,
      claimedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  });

  await rewriteReferences({db, oldId: invitationId, newId: authUid});

  if (invitation.userType === "superadmin") {
    try {
      await getAuth().setCustomUserClaims(authUid, {superadmin: true});
    } catch (err) {
      logger.error("claimInvitation: failed to set superadmin custom claim", err);
    }
  }

  return {claimed: true, userId: authUid, user: userPayload};
});

async function rewriteReferences(args: {
  db: FirebaseFirestore.Firestore;
  oldId: string;
  newId: string;
}): Promise<void> {
  const targets: Array<{collection: string; field: string}> = [
    {collection: "assignments", field: "assigneeId"},
    {collection: "cohortMembers", field: "individualUserId"},
  ];

  for (const target of targets) {
    try {
      const snap = await args.db
        .collection(target.collection)
        .where(target.field, "==", args.oldId)
        .get();
      if (snap.empty) continue;

      let batch = args.db.batch();
      let opsInBatch = 0;
      for (const docSnap of snap.docs) {
        batch.update(docSnap.ref, {
          [target.field]: args.newId,
          updatedAt: FieldValue.serverTimestamp(),
        });
        opsInBatch += 1;
        if (opsInBatch >= 400) {
          await batch.commit();
          batch = args.db.batch();
          opsInBatch = 0;
        }
      }
      if (opsInBatch > 0) {
        await batch.commit();
      }
    } catch (err) {
      logger.error(`claimInvitation: failed rewriting ${target.collection}.${target.field}`, err);
    }
  }
}
