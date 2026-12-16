import "server-only";
import { createDocumentStore, type DbClient } from "@/lib/db/firestore";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

// Service-role document store: bypasses RLS. Use only inside trusted server handlers.
export const adminDb = createDocumentStore(() => getSupabaseAdmin() as unknown as DbClient);
export { getSupabaseAdmin };
