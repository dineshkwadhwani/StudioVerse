import {FieldValue, getFirestore} from "firebase-admin/firestore";
import {HttpsError, onCall} from "firebase-functions/v2/https";
import {isUserAssociated, resolveActor} from "./helpers";

const TEMPLATE_KEYS = ["coach_company_t1", "coach_company_t2", "individual_t1"] as const;
type TemplateKey = (typeof TEMPLATE_KEYS)[number];

type SendIntroMessageInput = {
  tenantId?: unknown;
  receiverUserId?: unknown;
  templateKey?: unknown;
  subject?: unknown;
  body?: unknown;
};

type SendIntroMessageOutput = {
  status: "sent" | "duplicate";
  messageId: string;
};

function isValidTemplate(value: string): value is TemplateKey {
  return (TEMPLATE_KEYS as readonly string[]).includes(value);
}

export const sendIntroMessage = onCall(
  {region: "asia-south1"},
  async (request): Promise<SendIntroMessageOutput> => {
    if (!request.auth?.uid) {
      throw new HttpsError("unauthenticated", "Authentication is required.");
    }

    const data = (request.data ?? {}) as SendIntroMessageInput;
    const tenantId = String(data.tenantId ?? "").trim();
    const receiverUserId = String(data.receiverUserId ?? "").trim();
    const templateKeyRaw = String(data.templateKey ?? "").trim();
    const subject = String(data.subject ?? "").trim().slice(0, 200);
    const body = String(data.body ?? "").trim().slice(0, 4000);

    if (!tenantId || !receiverUserId || !templateKeyRaw || !subject || !body) {
      throw new HttpsError(
        "invalid-argument",
        "tenantId, receiverUserId, templateKey, subject, and body are required.",
      );
    }
    if (!isValidTemplate(templateKeyRaw)) {
      throw new HttpsError("invalid-argument", "Invalid templateKey.");
    }
    if (receiverUserId === request.auth.uid) {
      throw new HttpsError("invalid-argument", "Cannot send a message to yourself.");
    }

    const db = getFirestore();
    const actor = await resolveActor({db, uid: request.auth.uid});
    if (actor.tenantId !== tenantId) {
      throw new HttpsError("permission-denied", "Tenant mismatch.");
    }

    const receiverSnap = await db.collection("users").doc(receiverUserId).get();
    if (!receiverSnap.exists) throw new HttpsError("not-found", "Receiver not found.");
    const receiverData = receiverSnap.data() as Record<string, unknown>;
    if (String(receiverData.tenantId ?? "") !== tenantId) {
      throw new HttpsError("failed-precondition", "Receiver tenant mismatch.");
    }
    const receiverUserType = String(receiverData.userType ?? "");
    if (receiverUserType !== "company" && receiverUserType !== "professional" && receiverUserType !== "individual") {
      throw new HttpsError("failed-precondition", "Receiver type is not eligible.");
    }

    // Association rule for senders that are Coach/Company.
    if (actor.userType !== "individual" && isUserAssociated(receiverData)) {
      throw new HttpsError(
        "permission-denied",
        "Receiver is associated with another coach or company.",
      );
    }

    // Template eligibility per sender type.
    const isCoachCompanySender = actor.userType === "professional" || actor.userType === "company";
    const isIndividualSender = actor.userType === "individual";
    if (isCoachCompanySender && templateKeyRaw === "individual_t1") {
      throw new HttpsError("invalid-argument", "Template not allowed for sender type.");
    }
    if (isIndividualSender && templateKeyRaw !== "individual_t1") {
      throw new HttpsError("invalid-argument", "Template not allowed for sender type.");
    }

    // Duplicate prevention: one per sender→receiver per tenant.
    const dupeQuery = await db
      .collection("messages")
      .where("tenantId", "==", tenantId)
      .where("senderUserId", "==", actor.uid)
      .where("receiverUserId", "==", receiverUserId)
      .limit(1)
      .get();

    if (!dupeQuery.empty) {
      return {status: "duplicate", messageId: dupeQuery.docs[0].id};
    }

    // Receiver-side lock: when sender is Individual and receiver is Coach or
    // Company, the message is locked in the receiver's inbox until they pay
    // the unlock fee. Other directions are unlocked by default.
    const isLocked =
      isIndividualSender && (receiverUserType === "company" || receiverUserType === "professional");

    const messageRef = db.collection("messages").doc();
    await messageRef.set({
      tenantId,
      senderUserId: actor.uid,
      senderUserType: actor.userType,
      senderName: actor.fullName,
      senderEmail: actor.email,
      receiverUserId,
      receiverUserType,
      receiverName: String(receiverData.fullName ?? receiverData.name ?? "User").trim(),
      receiverEmail: String(receiverData.email ?? "").trim(),
      templateKey: templateKeyRaw,
      subject,
      body,
      isLocked,
      createdAt: FieldValue.serverTimestamp(),
    });

    return {status: "sent", messageId: messageRef.id};
  },
);
