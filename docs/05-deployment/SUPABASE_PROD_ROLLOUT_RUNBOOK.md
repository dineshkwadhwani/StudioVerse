# StudioVerse — Supabase Production Rollout & Cutover Runbook

**Replaces** the Firebase runbook (archived in `docs/_archive/pre-supabase-2026-12/`). Written December 2026 from the code and migrations in this repo. Secrets are referred to **by variable name only** — never paste values into docs, tickets or chat.

**Scope:** stand up (or promote) the production Supabase project, apply migrations, configure Auth/SMTP/Storage, set Vercel env vars and cron, run the Firestore → Supabase ETL during a write freeze, cut over, roll back if needed, and remove Firebase afterwards. Epic context: `docs/04-technical-stories/markdown/T6.md`.

## 0. Roles and prerequisites

| Role | Responsibility |
|---|---|
| Release owner | Runs the checklist, calls go/no-go |
| DB operator | Applies migrations, runs ETL, reconciliation |
| Vercel operator | Env vars, deploy, cron, domains |
| Comms owner | Announces maintenance window |

Prerequisites: Supabase org access; Vercel project access; Resend account with verified `thestudioverse.in`; Firebase CLI logged in as an account that can read prod project `studioverse-18552` (Firestore + Storage); Node 20+, repo checked out at the release commit; `npx tsc --noEmit` and `npm run build` green.

## 1. Projects

| Environment | Supabase project | Notes |
|---|---|---|
| Validation / dev | `ecmoklanovjgekpjnwve` | Already holds migrated data (13 users, 14 wallets, 29 transactions) and is the only instance today. |
| Production | **Decision required:** (A) promote `ecmoklanovjgekpjnwve` to prod, or (B) create a fresh prod project and apply everything below | (A) is simplest — the ETL is idempotent and re-run at cutover. (B) is cleaner (keeps test users/data out of prod) and is recommended before onboarding real customers. |

Whichever is chosen: region close to users (India → Mumbai/Singapore), strong DB password stored in the team password manager, enable **daily backups** (and PITR on a paid plan) before cutover.

Record per project: Project URL, anon key, service-role key, pooler connection string (names in §5). **The direct DB host is IPv6-only — use the pooler connection string** for `psql`/scripts.

## 2. Apply migrations (order matters)

Apply `supabase/migrations/` in filename order, once each, to an empty project:

| # | File | Purpose |
|---|---|---|
| 1 | `20260101000001_core_tables.sql` | 37 public tables (typed columns + `data jsonb`) |
| 2 | `20260101000002_rls.sql` | `app` schema helpers (`is_superadmin`, `is_company`, `is_professional`, `tenant_id`, …), guard triggers, RLS on all tables, policies |
| 3 | `20260101000003_storage.sql` | 9 buckets + storage policies |
| 4 | `20260101000004_grants.sql` | API-role table grants (RLS remains the gate) |
| 5 | `20260101000005_auth_claim_invitation.sql` | `claim_invitation` RPC (service-role only) |
| 6 | `20260101000006_wallet_tx_support.sql` | nullable treasury `user_id`, `apply_writes` RPC, wallet parity policies (**to be hardened in Phase 7**) |
| 7 | `20260101000007_return_debits_trigger.sql` | `return_debits_to_treasury` trigger on `wallet_transactions` |
| 8 | `20260101000008_tenants_data.sql` | `tenants.data jsonb` |

Methods: Supabase CLI (`supabase link` + `supabase db push`) **or** SQL editor / `psql` against the pooler string, running each file in order. After applying, regenerate types if the schema changed: `node scripts/gen-db-schema.mjs` (updates `src/lib/db/schema.generated.ts`) and commit.

**Verify:** 37 tables with RLS enabled (`select count(*) from pg_tables where schemaname='public' and rowsecurity`), 9 rows in `storage.buckets`, trigger `return_debits_to_treasury` present and enabled (`tgenabled = 'O'`), function `public.apply_writes` and `public.claim_invitation` exist.

## 3. Auth provider settings (Dashboard → Authentication)

1. **Providers → Email**: enabled. *Confirm email* on. Allow sign-in with password: **enabled** (app supports password + OTP).
2. **Email OTP Length**: Supabase default is **8**. Either set it to **6** (matches studio copy) or leave 8 — `LoginRegisterModal.tsx` accepts 6–8 digits (min 6). Pick one and record it in `QUALITY_PLAN.md` test data.
3. **Email OTP Expiration**: default 3600s is acceptable; shorten to 600–900s for prod.
4. **URL configuration**: Site URL = primary studio origin; add redirect URLs for each tenant domain (`coachingstudio.in`, `training-studio.in`, `recruitment-studio.com`) and the Vercel production URL.
5. **Phone provider**: disabled (identity is email).
6. **Rate limits**: raise "emails sent per hour" once custom SMTP is on (the built-in limit produces "Too many attempts").
7. **Email templates**: ensure the Magic Link / Confirm templates include `{{ .Token }}` so users see the code.
8. Do **not** disable sign-ups: self-registration creates auth users; role/tenant validation is enforced in `/api/auth/register`.

## 4. SMTP via Resend (`thestudioverse.in`)

1. Resend → Domains → `thestudioverse.in` verified (SPF, DKIM, return-path records). Sending uses a subdomain such as `send.thestudioverse.in`; do not disturb existing mailbox MX records at the apex.
2. Supabase → Project Settings → Authentication → SMTP: enable custom SMTP — host `smtp.resend.com`, port 465 (or 587), username `resend`, password = Resend API key (variable `RESEND_API_KEY`), sender e.g. `no-reply@thestudioverse.in`, sender name `StudioVerse`.
3. Send a test OTP to an external mailbox; confirm SPF/DKIM pass in headers and the mail is not spam-foldered.
4. App-level mail (notifications cron, `/api/mail/send`, welcome mails) also uses Resend via `RESEND_API_KEY`. **Known gap:** parts of the app still send from `coachingstudio.in` — unify (T6 US-T6-11) or verify that domain in Resend as well before cutover.

## 5. Environment variables (Vercel → Project → Settings → Environment Variables)

Set for **Production** (and Preview where useful). Names only:

| Variable | Scope | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | public | Project URL (also drives `next/image` host) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | public | Anon key (RLS-governed) |
| `SUPABASE_SERVICE_ROLE_KEY` | **server only** | `getSupabaseAdmin`, `adminDb`, `/api/fn`, cron |
| `RESEND_API_KEY` | server only | App mail + (via SMTP) auth mail. **Rotate at cutover (§11)** |
| `CRON_SECRET` | server only | Bearer secret for `/api/cron/notifications` (long random string) |
| `RAZORPAY_MODE` | server | `test` \| `live` \| `local` |
| `RAZORPAY_<TENANT>_TEST_API_KEY`, `RAZORPAY_<TENANT>_TEST_KEY_SECRET`, `RAZORPAY_<TENANT>_LIVE_API_KEY`, `RAZORPAY_<TENANT>_LIVE_KEY_SECRET` | server | Per studio; `<TENANT>` = `COACHING_STUDIO`, `TRAINING_STUDIO`, `RECRUITMENT_STUDIO` |
| `NEXT_PUBLIC_RAZORPAY_KEY_ID` | public | Fallback public key id |
| `GROQ_API_KEY` | server | Bot + assessment AI (`GROQ_CA_CERT_PATH` only behind corporate proxies) |
| `GROQ_MODEL` | server | Optional model for bot, assessment and Groq diagnostic requests; defaults to `llama-3.3-70b-versatile`. |
| `TELEGRAM_TOKEN`, `TELEGRAM_CHAT_ID` | server | Operational alerts |
| `ELEVEN_LAB_AGENT` | server | Voice agent id |
| `APP_ENV` / `NEXT_PUBLIC_APP_ENV` | server/public | Selects Razorpay mode when `RAZORPAY_MODE` unset |
| `NEXT_PUBLIC_TENANT_ID` / `NEXT_PUBLIC_STUDIO_TYPE` | public | Single-studio override (normally unset: multi-tenant by host/path) |

**Local-only / scripts (never set on Vercel):** `SUPABASE_CONNECTION_STRING` (pooler string used by `scripts/migrate-firestore.mts`), `SUPABASE_ACCESS_TOKEN` (CLI), Firebase CLI token in `~/.config/configstore/firebase-tools.json`.

**Legacy — remove after Phase 8:** all `FIREBASE_*`, `NEXT_PUBLIC_FIREBASE_*`, `PRD_*` variables.

Rules: never prefix a secret with `NEXT_PUBLIC_`; never log values; do not echo `.env.local`.

Set `GROQ_MODEL` locally in `.env.local` and in Vercel for production, using a model available to the configured Groq account. If unset, the former `GROQ_BOT_MODEL` is used for compatibility; migrate that setting to `GROQ_MODEL`. Restart the local server after changes; redeploy after changing Vercel environment variables.

## 6. Storage buckets

Created by migration 3 (verify in Dashboard → Storage):

| Bucket | Public | Read | Write |
|---|---|---|---|
| `profiles` | no | authenticated | owner folder (`<tenant>/<userId>/…`) |
| `tenants` | no | authenticated | superadmin |
| `assessments` | yes | anyone | superadmin |
| `programs` | yes | anyone | any authenticated (**parity — tighten in Phase 7**) |
| `events` | yes | anyone | any authenticated (**parity — tighten**) |
| `bot-hero-packages` | no | authenticated | superadmin |
| `promotion-packages` | no | authenticated | superadmin |
| `listing-packages` | no | authenticated | superadmin |
| `coin-packages` | yes | anyone | superadmin |

Private-bucket URLs written by the ETL are 10-year signed URLs. Set bucket file-size limits as desired.

## 7. Cron

`vercel.json` defines `GET /api/cron/notifications` at `0 2 * * *` (02:00 UTC). Vercel sends `Authorization: Bearer $CRON_SECRET` automatically when `CRON_SECRET` is set. Verify after deploy:

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://<prod-host>/api/cron/notifications                      # expect 401
curl -s -H "Authorization: Bearer $CRON_SECRET" https://<prod-host>/api/cron/notifications | head -c 300   # expect {"ok":true,...}
```

Check Vercel → Cron Jobs shows the job and `notification_logs` gains rows after the first run.

## 8. First superadmin

An existing superadmin (`user_type='superadmin'`, `tenant_id='platform'`) is carried over by the ETL. On a **fresh** project instead run `scripts/bootstrap-superadmin.mjs` (service role; see script header) — then sign in at `/admin` with OTP and set a password. Superadmins never self-register and cannot sign in through studio modals.

## 9. ETL run and cutover

### 9.1 Pre-cutover (T-7 … T-1 days)

- [ ] Prod Supabase configured per §1–§8; Vercel prod deploy of the release commit exists but is **not** serving the apex domains.
- [ ] Dry run: `npx tsx --tsconfig tsconfig.json scripts/migrate-firestore.mts` — record counts per collection (last known prod: users 14, wallets 15, walletTransactions 29, assessmentQuestions 644, assessments 9, programs 25, events 8, assignments 6, referrals 5, auditLogs 77, notificationLogs 28, guestLogs 4, categories 8, competency 5, invitations 2, tenants 1, languages 1, earningPackages 1, assessmentAttempts 1, assessmentReports 1).
- [ ] Refresh Firebase token: `npx firebase projects:list` (ETL reads the CLI token).
- [ ] Rehearse `--apply` on the validation/clone project; run the reconciliation checks (§9.4).
- [ ] Backup: Firestore export + Supabase backup/snapshot taken.
- [ ] Announce the maintenance window (target ≤ 60 min).

### 9.2 Write freeze (T-0)

1. Put the Firebase-era app in maintenance (maintenance banner / temporary rewrite) **or** — since the app already points at Supabase — simply keep studios on the maintenance page until verification is done. Goal: no new writes to Firestore during the final ETL.
2. Confirm no in-flight Razorpay orders (check pending `coin_orders`); pause the cron if it could mutate state (remove/disable it temporarily or leave `CRON_SECRET` unset until go-live).
3. Note the freeze start timestamp.

### 9.3 Final ETL

```bash
# From repo root with .env.local pointing at the TARGET project (names: NEXT_PUBLIC_SUPABASE_URL,
# SUPABASE_SERVICE_ROLE_KEY, SUPABASE_CONNECTION_STRING)
npx tsx --tsconfig tsconfig.json scripts/migrate-firestore.mts             # dry run — confirm counts
npx tsx --tsconfig tsconfig.json scripts/migrate-firestore.mts --apply     # full apply (users, data, storage)
```

**Never** combine `--apply` with `--skip-storage`: it overwrites migrated Supabase URLs with Firebase URLs. The ETL is idempotent (all writes are upserts), merges duplicate emails (highest role wins; wallet coins summed), provisions auth users by email with confirmed email, rewrites old uids and Firebase URLs, and disables the treasury trigger during load (re-enabled in `finally`).

### 9.4 Reconciliation (must all pass)

| Check | Expected |
|---|---|
| Row counts vs dry-run source counts | equal (users minus merged duplicates; phone-only auth accounts skipped) |
| `select sum(...)` wallet totals | issued/available/utilised match source totals (last: 100130 / 100000 / 130) |
| Ledger net per wallet = `available_coins` | 0 mismatches |
| `auth.users` linked to `public.users` | all `users.id` present; `legacy_firebase_uid` populated |
| Firebase URLs remaining in any `data`/URL column | 0 (`firebasestorage`) |
| Storage objects | count equals source (last: 67 across 9 buckets) and sample URLs return 200 |
| Trigger enabled | `tgenabled = 'O'` |
| Re-run `--apply` | counts unchanged (idempotent) |

### 9.5 Smoke tests (as each role; see `QUALITY_PLAN.md` smoke pack)

Superadmin `/admin` login (password + OTP) · each migrated studio user can request an OTP (mail arrives from `thestudioverse.in`) and sign in · wallet balances correct · a program/event/assessment page renders images · one assignment flow debits and the treasury receives the return · cron endpoint 401/200 · `next/image` loads Supabase URLs.

### 9.6 Go-live

1. Point domains (`coachingstudio.in`, `training-studio.in`, `recruitment-studio.com`) to the Vercel prod deployment (or promote the deployment already attached).
2. Re-enable cron / set `CRON_SECRET`.
3. Remove maintenance mode. Announce completion. Monitor `audit_logs`, Vercel logs and Supabase logs for 24 h.

## 10. Rollback

| Stage | Action |
|---|---|
| Before go-live (ETL or smoke fails) | Do nothing to traffic: Firestore remains the untouched source of truth (the ETL is read-only on Firebase). Fix and re-run the ETL (idempotent). |
| After go-live, within the rollback window | Vercel → Deployments → promote the previous deployment (note: it must still be the Firebase-backed build and Firebase must not yet be decommissioned). Writes made on Supabase after go-live are **not** back-synced; decide per incident whether to export them. |
| Schema/data bug | Restore the Supabase backup/PITR to the pre-cutover point, re-run migrations/ETL. |
| Bad deploy only | Vercel instant rollback to the last good Supabase-era deployment. |

Because rollback after go-live is lossy, keep the window short and keep Firebase read-only/untouched for the retention period (§11).

## 11. Post-cutover

1. **Retention window** (e.g. 14–30 days): keep Firebase project intact but unused; no writes.
2. **Remove Firebase from the repo** (Phase 8): deps `firebase`, `firebase-admin`, `@firebase/rules-unit-testing`; `src/services/firebase.ts` facade; `firebase.json`, `firestore.rules`, `firestore.rules.bak`, `firestore.indexes.json`, `storage.rules`, `functions/`, `firestore-debug.log`; scripts `reset-firestore-test.mjs`, `db:reset:*`, `emulator`; Firebase `remotePatterns` entry in `next.config.ts`; Firebase env vars in Vercel and `.env.local`. Run `npx tsc --noEmit` and `npm run build`.
3. **Rotate the Resend API key** (it was exposed during the migration): create a new key in Resend, update `RESEND_API_KEY` in Vercel **and** Supabase custom SMTP password, redeploy, send a test OTP, then revoke the old key. Rotate any other credential that appeared in logs/chats (Supabase service-role key if shared).
4. **Decommission Firebase**: final Firestore/Storage export archived; disable APIs/billing after retention.
5. **Harden** (Phase 7 items if not already done): wallet policies, open API routes, tenant isolation — see `docs/06-quality-testing/markdown/RULES_AUDIT_2026-12.md`.

## 12. Quick verification commands

```bash
npx tsc --noEmit && npm run lint && npm run build
curl -s -o /dev/null -w "%{http_code}\n" https://<host>/coaching-studio          # 200
curl -s -o /dev/null -w "%{http_code}\n" https://<host>/admin                     # 200
curl -s -o /dev/null -w "%{http_code}\n" https://<host>/coaching-studio/dashboard # 307 redirect to /coaching-studio/auth when signed out
```

## 13. Sign-off checklist

- [ ] Migrations 1–8 applied; RLS on 37 tables; 9 buckets
- [ ] Email provider + password enabled; OTP length decided; Site/redirect URLs set
- [ ] Resend domain verified; Supabase SMTP test passed
- [ ] Vercel env vars set (names in §5); `CRON_SECRET` set; cron verified
- [ ] Final ETL applied; reconciliation passed; idempotent re-run passed
- [ ] Smoke tests passed for all roles
- [ ] Domains switched; monitoring in place
- [ ] Resend key rotated; Firebase removal scheduled
