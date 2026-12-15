import * as functions from "firebase-functions/v2/https";
import * as admin from "firebase-admin";

const MASTER_SUPERADMIN_PHONE = "+919767676738";

type CompetencySeedRecord = {
  id: string;
  name: string;
  sortOrder: number;
  levels: Array<{
    level: number;
    label: string;
    description: string;
    scoreLevel?: string;
  }>;
};

const COMPETENCY_TABLES: CompetencySeedRecord[] = [
  {
    id: "corporate-professional-recommended",
    name: "Corporate / Professional (Recommended)",
    sortOrder: 1,
    levels: [
      { level: 1, label: "Beginner", description: "Limited exposure, learning fundamentals" },
      { level: 2, label: "Developing", description: "Applying skills with guidance" },
      { level: 3, label: "Proficient", description: "Consistently demonstrates competency independently" },
      { level: 4, label: "Advanced", description: "Strong capability, coaches others occasionally" },
      { level: 5, label: "Expert", description: "Recognized authority, mentors and shapes best practices" },
    ],
  },
  {
    id: "capability-based",
    name: "Capability-Based",
    sortOrder: 2,
    levels: [
      { level: 1, label: "Aware", description: "Understands the basic concepts and terminology but has little or no practical experience.", scoreLevel: "0.0 – 2.0" },
      { level: 2, label: "Practicing", description: "Has begun applying the competency in real situations and is developing consistency through experience.", scoreLevel: "2.1 – 4.0" },
      { level: 3, label: "Competent", description: "Demonstrates reliable performance and can independently apply the competency in most situations.", scoreLevel: "4.1 – 7.0" },
      { level: 4, label: "Advanced", description: "Applies the competency with confidence in complex situations and serves as a resource for others.", scoreLevel: "7.1 – 9.0" },
      { level: 5, label: "Expert", description: "Possesses exceptional mastery, influences strategy, and is recognized as a thought leader in the competency area.", scoreLevel: "9.1 – 10.0" },
    ],
  },
  {
    id: "learning-journey",
    name: "Learning Journey",
    sortOrder: 3,
    levels: [
      { level: 1, label: "Novice", description: "New to the competency and learning foundational concepts and practices.", scoreLevel: "0.0 – 2.0" },
      { level: 2, label: "Learner", description: "Actively developing skills through practice, feedback, and guided application.", scoreLevel: "2.1 – 4.0" },
      { level: 3, label: "Practitioner", description: "Regularly applies the competency effectively and achieves expected outcomes independently.", scoreLevel: "4.1 – 7.0" },
      { level: 4, label: "Specialist", description: "Demonstrates advanced expertise and can solve challenging problems within the competency area.", scoreLevel: "7.1 – 9.0" },
      { level: 5, label: "Expert", description: "Recognized master of the competency who develops innovative approaches and mentors others.", scoreLevel: "9.1 – 10.0" },
    ],
  },
  {
    id: "leadership-executive-competencies",
    name: "Leadership / Executive Competencies",
    sortOrder: 4,
    levels: [
      { level: 1, label: "Emerging", description: "Beginning to demonstrate the competency and showing potential for future growth.", scoreLevel: "0.0 – 2.0" },
      { level: 2, label: "Developing", description: "Building capability and applying the competency with increasing consistency and confidence.", scoreLevel: "2.1 – 4.0" },
      { level: 3, label: "Effective", description: "Demonstrates the competency consistently and achieves desired outcomes in most situations.", scoreLevel: "4.1 – 7.0" },
      { level: 4, label: "Accomplished", description: "Delivers strong results, influences others positively, and demonstrates leadership within the competency.", scoreLevel: "7.1 – 9.0" },
      { level: 5, label: "Exemplary", description: "Serves as a role model, inspires others, and sets the benchmark for excellence in the competency.", scoreLevel: "9.1 – 10.0" },
    ],
  },
  {
    id: "simple-universal",
    name: "Simple & Universal",
    sortOrder: 5,
    levels: [
      { level: 1, label: "Beginner", description: "Learning the basics and requires guidance to perform effectively.", scoreLevel: "0.0 – 2.0" },
      { level: 2, label: "Intermediate", description: "Demonstrates foundational capability and can perform routine tasks with some independence.", scoreLevel: "2.1 – 4.0" },
      { level: 3, label: "Proficient", description: "Performs independently and consistently meets expectations.", scoreLevel: "4.1 – 7.0" },
      { level: 4, label: "Advanced", description: "Demonstrates strong expertise and can guide others in applying the competency.", scoreLevel: "7.1 – 9.0" },
      { level: 5, label: "Expert", description: "Demonstrates mastery, drives innovation, and is recognized as a leading authority.", scoreLevel: "9.1 – 10.0" },
    ],
  },
];

async function isSuperAdminRequest(request: any): Promise<boolean> {
  const db = admin.firestore();
  const uid = request?.auth?.uid as string | undefined;
  const token = request?.auth?.token as Record<string, unknown> | undefined;
  const tokenRole = typeof token?.role === "string" ? token.role.trim().toLowerCase() : "";
  const tokenPhone = typeof token?.phone_number === "string" ? token.phone_number.trim() : "";
  const hasSuperadminClaim = token?.superadmin === true || tokenRole === "superadmin" || tokenRole === "super-admin";
  const isMasterSuperadminPhone = tokenPhone === MASTER_SUPERADMIN_PHONE;

  if (hasSuperadminClaim || isMasterSuperadminPhone) {
    return true;
  }

  if (!uid) {
    return false;
  }

  const userDoc = await db.collection("users").doc(uid).get();
  const userData = userDoc.data() as { userType?: string; role?: string } | undefined;
  const userType = (userData?.userType ?? "").trim().toLowerCase();
  const role = (userData?.role ?? "").trim().toLowerCase();

  return userType === "superadmin" || userType === "super-admin" || role === "superadmin" || role === "super-admin";
}

export const seedCompetencies = functions.onCall({
  region: "asia-south1",
}, async (request: any) => {
  const db = admin.firestore();

  if (!(await isSuperAdminRequest(request))) {
    throw new functions.HttpsError("permission-denied", "Only superadmins can seed competencies.");
  }

  const tenantId = typeof request?.data?.tenantId === "string" ? request.data.tenantId.trim() : "";
  if (!tenantId) {
    throw new functions.HttpsError("invalid-argument", "tenantId is required");
  }

  const existingSnapshot = await db.collection("competency").where("tenantId", "==", tenantId).get();
  const existingIds = new Set(existingSnapshot.docs.map((doc) => doc.id));

  let added = 0;
  let skipped = 0;

  const batch = db.batch();

  for (const competency of COMPETENCY_TABLES) {
    const docId = `${tenantId}__${competency.id}`;
    if (existingIds.has(docId)) {
      skipped += 1;
      continue;
    }

    batch.set(db.collection("competency").doc(docId), {
      tenantId,
      name: competency.name,
      sortOrder: competency.sortOrder,
      levels: competency.levels,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    added += 1;
  }

  if (added > 0) {
    await batch.commit();
  }

  return {
    added,
    skipped,
    total: COMPETENCY_TABLES.length,
  };
});