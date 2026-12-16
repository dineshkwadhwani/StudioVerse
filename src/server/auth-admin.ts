import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

const PAGE_SIZE = 1000;
const MAX_PAGES = 20;

async function findAuthUserIdByEmail(email: string): Promise<string | null> {
  const admin = getSupabaseAdmin();
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: PAGE_SIZE });
    if (error) throw new Error("Could not look up the auth user.");
    const match = data.users.find((u) => u.email?.toLowerCase() === email);
    if (match) return match.id;
    if (data.users.length < PAGE_SIZE) break;
  }
  return null;
}

// Creates a confirmed Supabase auth user for the email, or reuses the existing one.
export async function ensureAuthUserByEmail(args: {
  email: string;
  fullName: string;
}): Promise<{ id: string; created: boolean }> {
  const email = args.email.trim().toLowerCase();
  const admin = getSupabaseAdmin();
  const { data, error } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: { full_name: args.fullName },
  });
  if (data?.user) return { id: data.user.id, created: true };

  const existingId = await findAuthUserIdByEmail(email);
  if (existingId) return { id: existingId, created: false };
  throw new Error(error?.message || "Could not create the auth user.");
}

export async function deleteAuthUser(id: string): Promise<void> {
  await getSupabaseAdmin().auth.admin.deleteUser(id);
}
