// Creates (or promotes) a superadmin by email. Run once per environment:
//   node scripts/bootstrap-superadmin.mjs <email> "<Full Name>"
// Reads NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from .env.local.
import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";

const [emailArg, ...nameParts] = process.argv.slice(2);
const email = (emailArg ?? "").trim().toLowerCase();
const fullName = nameParts.join(" ").trim() || "StudioVerse Admin";

if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Usage: node scripts/bootstrap-superadmin.mjs <email> "<Full Name>"');
  process.exit(1);
}

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split("\n")
    .filter((line) => /^[A-Z_]+=/.test(line))
    .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "").trim()]),
);

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const existing = await admin.from("users").select("id").eq("email", email).maybeSingle();
let userId = existing.data?.id;

if (!userId) {
  const created = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (created.error) {
    const list = await admin.auth.admin.listUsers({ perPage: 1000 });
    userId = list.data?.users.find((u) => u.email?.toLowerCase() === email)?.id;
    if (!userId) throw created.error;
  } else {
    userId = created.data.user.id;
  }
}

const { error } = await admin.from("users").upsert(
  { id: userId, tenant_id: "platform", email, full_name: fullName, user_type: "superadmin", status: "active" },
  { onConflict: "id" },
);
if (error) throw error;
console.log(`Superadmin ready: ${email} (${userId})`);
