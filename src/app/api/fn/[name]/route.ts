import { NextResponse, type NextRequest } from "next/server";
import { requireAuthUser } from "@/lib/auth/server";
import { adminDb } from "@/server/db";
import { doc } from "@/lib/db/firestore";
import { functionRegistry } from "@/server/functions";
import { FnError, type FnCaller } from "@/server/functions/types";

export const maxDuration = 60;

async function resolveCaller(request: NextRequest): Promise<FnCaller | null> {
  const user = await requireAuthUser(request);
  if (!user) return null;

  const snapshot = await adminDb.getDoc(doc({}, "users", user.id));
  const row = snapshot.exists() ? snapshot.data() : null;
  return {
    uid: user.id,
    email: user.email ?? null,
    profile: row
      ? {
          id: user.id,
          tenantId: String(row.tenantId ?? ""),
          userType: row.userType,
          status: String(row.status ?? ""),
          fullName: String(row.fullName ?? ""),
          associatedCompanyId: row.associatedCompanyId ? String(row.associatedCompanyId) : null,
        }
      : null,
  };
}

// Single entry point replacing Firebase callable functions: POST /api/fn/<name> with { data }.
export async function POST(request: NextRequest, context: { params: Promise<{ name: string }> }) {
  const { name } = await context.params;
  const handler = functionRegistry[name];
  if (!handler) {
    return NextResponse.json({ error: { code: "not-found", message: `Unknown function "${name}".` } }, { status: 404 });
  }

  try {
    const caller = await resolveCaller(request);
    if (!caller) throw new FnError("unauthenticated", "Authentication is required.");
    const body = (await request.json().catch(() => ({}))) as { data?: Record<string, unknown> };
    const result = await handler(body.data ?? {}, caller);
    return NextResponse.json({ data: result ?? null });
  } catch (error) {
    if (error instanceof FnError) {
      return NextResponse.json({ error: { code: error.code, message: error.message, details: (error as { details?: unknown }).details } }, { status: error.status });
    }
    console.error(`[fn:${name}]`, error);
    return NextResponse.json({ error: { code: "internal", message: "Something went wrong. Please try again." } }, { status: 500 });
  }
}
