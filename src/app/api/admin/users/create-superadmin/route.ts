import { NextRequest, NextResponse } from "next/server";
import { requireAuthUser } from "@/lib/auth/server";
import { adminDb, getSupabaseAdmin } from "@/server/db";
import { collection, doc, limit, query, serverTimestamp, where, type QueryDocumentSnapshot } from "@/lib/db/firestore";

type UserDoc = {
  userType?: "superadmin" | "company" | "professional" | "individual";
  status?: "active" | "inactive";
};

type CreateSuperadminBody = {
  fullName?: string;
  email?: string;
  phoneE164?: string;
  status?: "active" | "inactive";
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const INACTIVE_BAN_DURATION = "876000h";

class RequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

// Phone is an optional profile field; returns "" when none was provided.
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
  return `+${digits}`;
}

async function findPendingInvitation(args: { phoneE164: string; email: string }): Promise<QueryDocumentSnapshot | null> {
  const byEmail = await adminDb.getDocs(
    query(collection({}, "invitations"), where("email", "==", args.email), where("status", "==", "pending"), limit(1)),
  );
  if (!byEmail.empty) {
    return byEmail.docs[0];
  }

  if (!args.phoneE164) {
    return null;
  }

  const byPhone = await adminDb.getDocs(
    query(collection({}, "invitations"), where("phoneE164", "==", args.phoneE164), where("status", "==", "pending"), limit(1)),
  );
  return byPhone.empty ? null : byPhone.docs[0];
}

async function assertNoExistingUser(email: string) {
  const byEmail = await adminDb.getDocs(query(collection({}, "users"), where("email", "==", email), limit(1)));
  if (!byEmail.empty) {
    throw new RequestError("This email is already linked to another user.", 409);
  }
}

// Reuses an existing auth account for the email (e.g. a prior sign-in without a profile row), otherwise creates one.
async function createOrFindAuthUser(args: { email: string; fullName: string; inactive: boolean }): Promise<{ id: string; created: boolean }> {
  const admin = getSupabaseAdmin();
  const created = await admin.auth.admin.createUser({
    email: args.email,
    email_confirm: true,
    user_metadata: { full_name: args.fullName },
    ...(args.inactive ? { ban_duration: INACTIVE_BAN_DURATION } : {}),
  });
  if (!created.error) {
    return { id: created.data.user.id, created: true };
  }

  for (let page = 1; page <= 20; page += 1) {
    const list = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (list.error) {
      break;
    }
    const match = list.data.users.find((candidate) => candidate.email?.toLowerCase() === args.email);
    if (match) {
      return { id: match.id, created: false };
    }
    if (list.data.users.length < 1000) {
      break;
    }
  }
  throw new Error(created.error.message);
}

export async function POST(request: NextRequest) {
  let createdAuthId: string | null = null;
  try {
    const authUser = await requireAuthUser(request);
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const actorSnap = await adminDb.getDoc(doc({}, "users", authUser.id));
    const actor = actorSnap.exists() ? { id: actorSnap.id, ...(actorSnap.data() as UserDoc) } : null;
    if (!actor || actor.userType !== "superadmin" || actor.status !== "active") {
      return NextResponse.json({ error: "Only active superadmins can create superadmins." }, { status: 403 });
    }

    const body = (await request.json()) as CreateSuperadminBody;
    const fullName = String(body.fullName ?? "").trim();
    const email = String(body.email ?? "").trim().toLowerCase();
    const phoneE164 = normalizePhone(String(body.phoneE164 ?? ""));
    const status = body.status === "inactive" ? "inactive" : "active";

    if (!fullName) {
      return NextResponse.json({ error: "Name is required." }, { status: 400 });
    }
    if (!email || !EMAIL_PATTERN.test(email)) {
      return NextResponse.json({ error: "A valid email is required." }, { status: 400 });
    }
    if (phoneE164 && phoneE164.length < 10) {
      return NextResponse.json({ error: "Phone number must be valid." }, { status: 400 });
    }

    const pendingInvitation = await findPendingInvitation({ phoneE164, email });
    if (pendingInvitation) {
      const data = pendingInvitation.data() as Record<string, unknown>;
      if (String(data.userType ?? "") !== "superadmin") {
        return NextResponse.json({ error: "A pending invitation already exists for this phone or email." }, { status: 409 });
      }
    }

    await assertNoExistingUser(email);

    const authAccount = await createOrFindAuthUser({ email, fullName, inactive: status === "inactive" });
    if (authAccount.created) {
      createdAuthId = authAccount.id;
    }
    const userId = authAccount.id;

    const userPayload: Record<string, unknown> = {
      tenantId: "platform",
      userType: "superadmin",
      status,
      firstName: "",
      lastName: "",
      fullName,
      email,
      phoneE164: phoneE164 || null,
      companyName: "",
      associatedCompanyId: null,
      associatedProfessionalId: null,
      createdByUserId: actor.id,
      createdByRole: "superadmin",
      assignmentEligible: true,
      mandatoryProfileCompleted: false,
      profileCompletionPercent: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await adminDb.runTransaction({}, async (transaction) => {
      transaction.set(doc({}, "users", userId), userPayload, { merge: true });

      if (pendingInvitation) {
        transaction.update(pendingInvitation.ref, {
          status: "claimed",
          claimedUserId: userId,
          claimedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });

    return NextResponse.json({
      status: "ok",
      user: {
        id: userId,
        uid: userId,
        userId,
        ...userPayload,
      },
    });
  } catch (error) {
    if (createdAuthId) {
      try {
        await getSupabaseAdmin().auth.admin.deleteUser(createdAuthId);
      } catch {
        // Best-effort cleanup only.
      }
    }

    if (error instanceof RequestError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Internal error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
