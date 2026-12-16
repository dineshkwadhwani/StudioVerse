/**
 * One-off, idempotent ETL: production Firestore + Storage -> Supabase.
 *
 *   npx tsx --tsconfig tsconfig.json scripts/migrate-firestore.mts            # dry run (reads only, writes nothing)
 *   npx tsx --tsconfig tsconfig.json scripts/migrate-firestore.mts --apply    # provisions auth users, copies data + files
 *
 * Reads Firestore/Storage over REST with the Firebase CLI login token (firebase login),
 * writes to Supabase with the service-role key from .env.local. Safe to re-run: every write is an upsert.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { createClient } from "@supabase/supabase-js";
import { createDocumentStore, doc, Timestamp, type DbClient } from "../src/lib/db/firestore";

const APPLY = process.argv.includes("--apply");
const SKIP_STORAGE = process.argv.includes("--skip-storage");
const PROJECT = "studioverse-18552";
const STORAGE_BUCKET = `${PROJECT}.firebasestorage.app`;
const FS_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const USER_TYPE_RANK: Record<string, number> = { superadmin: 0, company: 1, professional: 2, individual: 3 };
const PRIVATE_URL_TTL_SECONDS = 60 * 60 * 24 * 365 * 10;

// Parents before children so foreign keys are satisfied.
const LOAD_ORDER = [
  "tenants", "languages", "categories", "competency", "earningPackages",
  "users", "invitations",
  "wallets", "walletTransactions",
  "programs", "events", "assessments", "assessmentQuestions", "assignments",
  "assessmentAttempts", "assessmentReports",
  "referrals", "auditLogs", "notificationLogs", "guestLogs",
];

function loadEnv(): Record<string, string> {
  const text = fs.readFileSync(path.join(process.cwd(), ".env.local"), "utf8");
  const env: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (match) env[match[1]] = match[2].trim().replace(/^["']|["']$/g, "");
  }
  return env;
}

const env = loadEnv();
const cli = JSON.parse(fs.readFileSync(path.join(os.homedir(), ".config/configstore/firebase-tools.json"), "utf8"));
const GOOGLE = { Authorization: `Bearer ${cli.tokens.access_token}` };

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const store = createDocumentStore(() => admin as unknown as DbClient);

/* ----------------------------- Firestore reading ---------------------------- */

type FsValue = Record<string, unknown>;

function decode(value: FsValue): unknown {
  if ("stringValue" in value) return value.stringValue;
  if ("integerValue" in value) return Number(value.integerValue);
  if ("doubleValue" in value) return value.doubleValue;
  if ("booleanValue" in value) return value.booleanValue;
  if ("nullValue" in value) return null;
  if ("timestampValue" in value) return Timestamp.fromDate(new Date(value.timestampValue as string));
  if ("mapValue" in value) {
    const fields = ((value.mapValue as { fields?: Record<string, FsValue> }).fields ?? {});
    return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, decode(v)]));
  }
  if ("arrayValue" in value) return ((value.arrayValue as { values?: FsValue[] }).values ?? []).map(decode);
  if ("geoPointValue" in value || "referenceValue" in value || "bytesValue" in value) {
    throw new Error(`Unsupported Firestore value type: ${Object.keys(value)[0]}`);
  }
  return null;
}

type SourceDoc = { id: string; data: Record<string, unknown> };

async function readCollection(name: string): Promise<SourceDoc[]> {
  const docs: SourceDoc[] = [];
  let token: string | undefined;
  do {
    const response = await fetch(`${FS_BASE}/${name}?pageSize=300${token ? `&pageToken=${token}` : ""}`, { headers: GOOGLE });
    const page = (await response.json()) as { documents?: { name: string; fields?: Record<string, FsValue> }[]; nextPageToken?: string; error?: { message: string } };
    if (page.error) throw new Error(`Firestore read ${name}: ${page.error.message}`);
    for (const d of page.documents ?? []) {
      const fields = d.fields ?? {};
      docs.push({
        id: d.name.split("/").pop() as string,
        data: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, decode(v)])),
      });
    }
    token = page.nextPageToken;
  } while (token);
  return docs;
}

async function listCollections(): Promise<string[]> {
  const response = await fetch(`${FS_BASE}:listCollectionIds`, { method: "POST", headers: GOOGLE, body: "{}" });
  return ((await response.json()) as { collectionIds: string[] }).collectionIds;
}

/* ------------------------------ user planning ------------------------------- */

type UserPlan = { oldUid: string; newId: string; email: string; doc: SourceDoc };

async function findAuthUserIdByEmail(email: string): Promise<string | null> {
  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const match = data.users.find((u) => u.email?.toLowerCase() === email);
    if (match) return match.id;
    if (data.users.length < 1000) break;
  }
  return null;
}

async function provisionAuthUser(email: string, fullName: string): Promise<string> {
  const existing = await findAuthUserIdByEmail(email);
  if (existing) return existing;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (error || !data.user) throw new Error(`createUser ${email}: ${error?.message}`);
  return data.user.id;
}

/* ------------------------------- rewriting ---------------------------------- */

function deepMap(value: unknown, fn: (s: string) => string): unknown {
  if (typeof value === "string") return fn(value);
  if (Array.isArray(value)) return value.map((v) => deepMap(v, fn));
  if (value && typeof value === "object" && !(value instanceof Timestamp)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deepMap(v, fn)]));
  }
  return value;
}

const FIREBASE_URL = /https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/[^/\s"']+\/o\/([^?\s"']+)(\?[^\s"']*)?/g;

/* ---------------------------------- main ------------------------------------ */

async function main() {
  console.log(APPLY ? "MODE: APPLY (writes to Supabase)" : "MODE: DRY RUN (no writes)");

  const collections = await listCollections();
  const source: Record<string, SourceDoc[]> = {};
  for (const name of collections) source[name] = await readCollection(name);
  console.log("Source counts:", Object.fromEntries(Object.entries(source).map(([k, v]) => [k, v.length])));

  const unhandled = collections.filter((c) => !LOAD_ORDER.includes(c) && source[c].length > 0);
  console.log("Collections not in load order (data skipped unless handled below):", unhandled);

  // Users: one account per email; keep the highest-ranked type when an email repeats.
  const byEmail = new Map<string, SourceDoc[]>();
  const noEmail: SourceDoc[] = [];
  for (const user of source.users ?? []) {
    const email = String(user.data.email ?? "").trim().toLowerCase();
    if (!email) noEmail.push(user);
    else byEmail.set(email, [...(byEmail.get(email) ?? []), user]);
  }
  const kept: { email: string; doc: SourceDoc }[] = [];
  const skippedUids = new Set<string>();
  const mergedInto = new Map<string, string>(); // duplicate-email uid -> kept uid
  for (const [email, docs] of byEmail) {
    docs.sort((a, b) => (USER_TYPE_RANK[String(a.data.userType)] ?? 9) - (USER_TYPE_RANK[String(b.data.userType)] ?? 9));
    kept.push({ email, doc: docs[0] });
    for (const extra of docs.slice(1)) {
      skippedUids.add(extra.id);
      mergedInto.set(extra.id, docs[0].id);
    }
  }
  for (const user of noEmail) skippedUids.add(user.id);
  console.log(`Users: ${kept.length} kept, ${skippedUids.size} skipped (${[...skippedUids].join(", ")}), ${noEmail.length} without email`);

  // Existing uid -> uuid links make re-runs stable.
  const existingLinks = new Map<string, string>();
  const { data: linked } = await admin.from("users").select("id, legacy_firebase_uid").not("legacy_firebase_uid", "is", null);
  for (const row of linked ?? []) existingLinks.set(row.legacy_firebase_uid as string, row.id as string);

  const plans: UserPlan[] = [];
  for (const { email, doc: userDoc } of kept) {
    let newId = existingLinks.get(userDoc.id);
    if (!newId) newId = APPLY ? await provisionAuthUser(email, String(userDoc.data.fullName ?? "")) : randomUUID();
    plans.push({ oldUid: userDoc.id, newId, email, doc: userDoc });
  }
  const uidMap = new Map(plans.map((p) => [p.oldUid, p.newId]));
  // Duplicate accounts of the same person fold into the kept account so no wallet/ledger rows are lost.
  for (const [duplicate, keeper] of mergedInto) uidMap.set(duplicate, uidMap.get(keeper)!);

  // References that point at a skipped user are reported, never silently remapped.
  const orphanRefs: string[] = [];
  const rewriteIds = (s: string): string => {
    let out = s;
    for (const [oldUid, newId] of uidMap) if (out.includes(oldUid)) out = out.split(oldUid).join(newId);
    return out;
  };
  const mentionsSkipped = (value: unknown): boolean => {
    let hit = false;
    deepMap(value, (s) => {
      for (const uid of skippedUids) if (!mergedInto.has(uid) && s.includes(uid)) hit = true;
      return s;
    });
    return hit;
  };

  // Storage: copy files first so URLs in documents can be rewritten.
  const urlMap = new Map<string, string>();
  const renamedPaths = new Map<string, string>(); // object names Supabase rejects are sanitized
  const bucketPublic = new Map<string, boolean>();
  if (!SKIP_STORAGE) {
    const client = new pg.Client({ connectionString: env.SUPABASE_CONNECTION_STRING, ssl: { rejectUnauthorized: false } });
    await client.connect();
    for (const row of (await client.query("select id, public from storage.buckets")).rows) bucketPublic.set(row.id, row.public);
    await client.end();

    const objects: { name: string; contentType?: string }[] = [];
    let pageToken: string | undefined;
    do {
      const response = await fetch(
        `https://storage.googleapis.com/storage/v1/b/${STORAGE_BUCKET}/o?maxResults=500${pageToken ? `&pageToken=${pageToken}` : ""}`,
        { headers: GOOGLE },
      );
      const page = (await response.json()) as { items?: { name: string; contentType?: string }[]; nextPageToken?: string; error?: { message: string } };
      if (page.error) throw new Error(`Storage list: ${page.error.message}`);
      objects.push(...(page.items ?? []).filter((o) => !o.name.endsWith("/")));
      pageToken = page.nextPageToken;
    } while (pageToken);
    console.log(`Storage: ${objects.length} objects`);

    const toBucket = (segment: string) => segment.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
    let copied = 0;
    for (const object of objects) {
      const [segment, ...rest] = object.name.split("/");
      const bucket = toBucket(segment);
      const objectPath = rest.join("/").replace(/[^A-Za-z0-9!_.*'()/-]/g, "_");
      if (objectPath !== rest.join("/")) renamedPaths.set(object.name, `${segment}/${objectPath}`);
      if (!bucketPublic.has(bucket) || !objectPath) {
        console.warn(`  skip (no bucket "${bucket}"): ${object.name}`);
        continue;
      }
      const storageApi = admin.storage.from(bucket);
      if (APPLY) {
        const download = await fetch(
          `https://storage.googleapis.com/storage/v1/b/${STORAGE_BUCKET}/o/${encodeURIComponent(object.name)}?alt=media`,
          { headers: GOOGLE },
        );
        if (!download.ok) throw new Error(`Download ${object.name}: ${download.status}`);
        const { error } = await storageApi.upload(objectPath, Buffer.from(await download.arrayBuffer()), {
          upsert: true,
          contentType: object.contentType,
        });
        if (error) throw new Error(`Upload ${object.name}: ${error.message}`);
      }
      const url = bucketPublic.get(bucket)
        ? storageApi.getPublicUrl(objectPath).data.publicUrl
        : APPLY
          ? (await storageApi.createSignedUrl(objectPath, PRIVATE_URL_TTL_SECONDS)).data?.signedUrl ?? ""
          : `signed://${bucket}/${objectPath}`;
      urlMap.set(object.name, url);
      copied += 1;
    }
    console.log(`Storage: ${copied} objects ${APPLY ? "copied" : "would be copied"}`);
  }

  let unresolvedUrls = 0;
  const rewriteUrls = (s: string): string =>
    s.replace(FIREBASE_URL, (match, encodedPath: string) => {
      const mapped = urlMap.get(decodeURIComponent(encodedPath));
      if (!mapped) {
        unresolvedUrls += 1;
        console.warn(`  unresolved storage URL: ${decodeURIComponent(encodedPath)}`);
      }
      return mapped ?? match;
    });

  // Migrated file URLs keep the old uid in their object path, so shield them from the uid rewrite.
  const rewriteStringWithUrls = (s: string): string => {
    const renamed = renamedPaths.get(s);
    if (renamed) return renamed;
    const shielded: string[] = [];
    const withUrls = rewriteUrls(s).replace(/https:\/\/[^\s"']*\/storage\/v1\/object\/[^\s"']*/g, (url) => {
      shielded.push(url);
      return `\u0000${shielded.length - 1}\u0000`;
    });
    return rewriteIds(withUrls).replace(/\u0000(\d+)\u0000/g, (_m, i: string) => shielded[Number(i)]);
  };

  const transform = <T,>(value: T): T => deepMap(value, (s) => rewriteStringWithUrls(s)) as T;

  // Wallet-ledger triggers must not fire for historical rows (they would double-credit the treasury).
  const pgClient = new pg.Client({ connectionString: env.SUPABASE_CONNECTION_STRING, ssl: { rejectUnauthorized: false } });
  await pgClient.connect();
  if (APPLY) await pgClient.query("alter table public.wallet_transactions disable trigger return_debits_to_treasury");

  const knownUsers = new Set(uidMap.values());
  const uuidFields = new Map<string, string[]>();
  {
    const rows = (await pgClient.query("select table_name, column_name from information_schema.columns where table_schema = 'public' and data_type = 'uuid' and column_name <> 'id'")).rows as { table_name: string; column_name: string }[];
    const camel = (v: string) => v.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase());
    const snake = (v: string) => v.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
    for (const name of LOAD_ORDER) {
      const table = snake(name);
      const fields = rows.filter((r) => r.table_name === table).map((r) => camel(r.column_name));
      if (fields.length === 0 && /^[a-z]/.test(name)) console.log(`  (no uuid columns matched for ${name} as table ${table})`);
      uuidFields.set(name, fields);
    }
  }

  const written: Record<string, number> = {};
  let merged = 0;
  try {
    for (const name of LOAD_ORDER) {
      const items = new Map<string, Record<string, unknown>>();
      for (const sourceDoc of source[name] ?? []) {
        if (name === "users" && skippedUids.has(sourceDoc.id)) continue;
        if (name !== "users" && (mentionsSkipped(sourceDoc.data) || mentionsSkipped(sourceDoc.id))) {
          orphanRefs.push(`${name}/${sourceDoc.id}`);
          continue;
        }

        const data = transform(sourceDoc.data) as Record<string, unknown>;
        let id = rewriteIds(sourceDoc.id);
        if (name === "users") {
          const plan = plans.find((p) => p.oldUid === sourceDoc.id)!;
          id = plan.newId;
          Object.assign(data, { legacyFirebaseUid: sourceDoc.id, email: plan.email });
          delete data.uid;
          delete data.userId;
        }

        if (name !== "users" && name !== "wallets" && name !== "walletTransactions") {
          // A uuid column must hold a migrated user; anything else (invitee ids, empty strings) is kept as legacy data.
          for (const field of uuidFields.get(name) ?? []) {
            const value = data[field];
            if (value === undefined || value === null) continue;
            if (typeof value === "string" && knownUsers.has(value)) continue;
            if (value !== "") data[`legacy${field[0].toUpperCase()}${field.slice(1)}`] = value;
            data[field] = null;
          }
        }

        const existing = items.get(id);
        if (existing && name === "wallets") {
          // Two wallets collapsed into one (merged duplicate account): add the balances.
          for (const field of ["totalIssuedCoins", "availableCoins", "utilizedCoins"]) {
            existing[field] = Number(existing[field] ?? 0) + Number(data[field] ?? 0);
          }
          const earliest = (a: unknown, b: unknown) => (a instanceof Timestamp && b instanceof Timestamp && b.toMillis() < a.toMillis() ? b : a);
          existing.createdAt = earliest(existing.createdAt, data.createdAt);
          merged += 1;
        } else {
          items.set(id, data);
        }
      }
      for (const [id, data] of items) {
        if (APPLY) await store.setDoc(doc({}, name, id), data);
      }
      const count = items.size;
      written[name] = count;
    }
  } finally {
    if (APPLY) await pgClient.query("alter table public.wallet_transactions enable trigger return_debits_to_treasury");
    await pgClient.end();
  }

  console.log(`${APPLY ? "Written" : "Would write"}:`, written);
  console.log(`Documents referencing skipped users (not migrated): ${orphanRefs.length}`, orphanRefs);
  console.log(`Wallets merged into an existing wallet: ${merged}`);
  console.log(`Firebase storage URLs without a copied object: ${unresolvedUrls}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
