import "server-only";
import { adminDb } from "@/server/db";
import { collection, doc, limit, query, serverTimestamp, where } from "@/lib/db/firestore";
import { FnError, str, type FnHandler } from "@/server/functions/types";
import { isUserAssociated, resolveActor } from "./helpers";

const TEMPLATE_KEYS = ["coach_company_t1", "coach_company_t2", "individual_t1"] as const;
type TemplateKey = (typeof TEMPLATE_KEYS)[number];

type SendIntroMessageOutput = {
  status: "sent" | "duplicate";
  messageId: string;
};

function isValidTemplate(value: string): value is TemplateKey {
  return (TEMPLATE_KEYS as readonly string[]).includes(value);
}

export const sendIntroMessage: FnHandler = async (data, caller): Promise<SendIntroMessageOutput> => {
  const tenantId = str(data.tenantId);
  const receiverUserId = str(data.receiverUserId);
  const templateKeyRaw = str(data.templateKey);
  const subject = str(data.subject).slice(0, 200);
  const body = str(data.body).slice(0, 4000);

  if (!tenantId || !receiverUserId || !templateKeyRaw || !subject || !body) {
    throw new FnError("invalid-argument", "tenantId, receiverUserId, templateKey, subject, and body are required.");
  }
  if (!isValidTemplate(templateKeyRaw)) {
    throw new FnError("invalid-argument", "Invalid templateKey.");
  }
  if (receiverUserId === caller.uid) {
    throw new FnError("invalid-argument", "Cannot send a message to yourself.");
  }

  const actor = await resolveActor(caller.uid);
  if (actor.tenantId !== tenantId) {
    throw new FnError("permission-denied", "Tenant mismatch.");
  }

  const receiverSnap = await adminDb.getDoc(doc({}, "users", receiverUserId));
  if (!receiverSnap.exists()) throw new FnError("not-found", "Receiver not found.");
  const receiverData = receiverSnap.data() as Record<string, unknown>;
  if (String(receiverData.tenantId ?? "") !== tenantId) {
    throw new FnError("failed-precondition", "Receiver tenant mismatch.");
  }
  const receiverUserType = String(receiverData.userType ?? "");
  if (receiverUserType !== "company" && receiverUserType !== "professional" && receiverUserType !== "individual") {
    throw new FnError("failed-precondition", "Receiver type is not eligible.");
  }

  // Association rule for senders that are Coach/Company.
  if (actor.userType !== "individual" && isUserAssociated(receiverData)) {
    throw new FnError("permission-denied", "Receiver is associated with another coach or company.");
  }

  // Template eligibility per sender type.
  const isCoachCompanySender = actor.userType === "professional" || actor.userType === "company";
  const isIndividualSender = actor.userType === "individual";
  if (isCoachCompanySender && templateKeyRaw === "individual_t1") {
    throw new FnError("invalid-argument", "Template not allowed for sender type.");
  }
  if (isIndividualSender && templateKeyRaw !== "individual_t1") {
    throw new FnError("invalid-argument", "Template not allowed for sender type.");
  }

  // Duplicate prevention: one per sender→receiver per tenant.
  const dupe = await adminDb.getDocs(
    query(
      collection({}, "messages"),
      where("tenantId", "==", tenantId),
      where("senderUserId", "==", actor.uid),
      where("receiverUserId", "==", receiverUserId),
      limit(1),
    ),
  );
  if (!dupe.empty) {
    return { status: "duplicate", messageId: dupe.docs[0].id };
  }

  // Individual→Coach/Company messages stay locked until the receiver pays the unlock fee.
  const isLocked = isIndividualSender && (receiverUserType === "company" || receiverUserType === "professional");

  const messageRef = await adminDb.addDoc(collection({}, "messages"), {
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
    createdAt: serverTimestamp(),
  });

  return { status: "sent", messageId: messageRef.id };
};
