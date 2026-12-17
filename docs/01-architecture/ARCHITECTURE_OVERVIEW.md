# StudioVerse Architecture Overview

StudioVerse is a multi-tenant platform: one Next.js 16 (App Router, TypeScript) codebase serving three studios — **Coaching Studio**, **Training Studio**, **Recruitment Studio** — on a **Supabase** backend (Postgres + Auth + Storage + RLS), deployed on Vercel. The Firebase backend was replaced; a Firestore-API-compatible shim keeps most application code unchanged.

Related docs: `DATABASE_SPECIFICATION.md`, `AUTH_AND_ACCESS.md`, `API_AND_SERVER_FUNCTIONS_REFERENCE.md`, `StudioVerse_Technical_architecture_Master_part1.md` (frontend), `..._part2.md` (backend), `WHITE_LABEL_FOUNDATION.md`, `BRANDING_TOKENS.md`. Pre-migration docs: `docs/_archive/pre-supabase-2026-12/`.

## 1. Layers

```
Browser (React, client components)
  └─ services/*.service.ts ──► lib/db/firestore.ts (shim, anon key + user JWT, RLS applies)
  └─ lib/db/functions.ts   ──► POST /api/fn/<name>  (Bearer access token)
Next.js server (Vercel)
  ├─ src/proxy.ts            tenant host rewrite + role guard
  ├─ src/app/api/**          route handlers (auth, admin, payments, bot, mail, cron)
  ├─ src/server/functions/** trusted business logic (wallet, messaging, content, seeds)
  └─ src/server/db.ts        adminDb: same shim, service-role client (bypasses RLS)
Supabase: Postgres (jsonb document tables) · Auth (email OTP + password) · Storage · RLS · RPCs
External: Resend (email), Razorpay (payments), Groq (AI), Telegram (diagnostics)
```

Rules: React components never touch the database directly; `src/services` is the only data-access layer; privileged/trusted logic lives in `src/server` or API routes; the service-role key never reaches the client.

## 2. Repository layout

| Path | Role |
|---|---|
| `src/app/` | Routes and layouts: `/` umbrella landing, `/{tenant}/*` studio pages, `/admin`, `/api/*`, `/test/*` |
| `src/modules/` | Feature modules (UI + feature logic) |
| `src/services/` | Data access per domain (`*.service.ts`) |
| `src/hooks/` | React hooks only |
| `src/tenants/`, `src/types/tenant.ts` | Per-studio `TenantConfig` and notification templates |
| `src/lib/` | `db` (shim), `auth`, `supabase`, `tenant`, `payments`, `ai`, `notifications`, `validation`, `rate-limit` |
| `src/server/` | Server-only: `functions/`, `db.ts`, `auth-admin.ts`, `notifications/`, `seed-data/` |
| `src/proxy.ts` | Next 16 proxy (formerly middleware) |
| `supabase/migrations/` | Eight SQL migrations (schema, RLS, storage, RPCs) |
| `scripts/` | `bootstrap-superadmin.mjs`, `gen-db-schema.mjs`, `migrate-firestore.mts`, `seed-languages.mjs`, `build-bot-knowledge.mjs`, `reset-firestore-test.mjs` (legacy) |

## 3. Tenant model and routing

Tenant configs: `coaching-studio` (coachingstudio.in), `training-studio` (training-studio.in), `recruitment-studio` (recruitment-studio.com). Stored in code (`src/tenants`) and as rows in `tenants` (status, `root_context`, wallet/lead/mail/bot config).

`src/proxy.ts`:
1. Bypasses `/api`, `/_next`, static assets and `/admin`.
2. Redirects page requests from `trainingstudio.in` and `www.trainingstudio.in` to `https://www.thestudioverse.in/training-studio`, preserving tenant-relative paths and query strings. API, static and global admin paths retain their existing handling.
3. Otherwise resolves tenant from the host (`resolveTenantByHost`: strips port and `www.`, matches domain or subdomain). On a tenant domain, `/` → `/{tenant}` and other paths → `/{tenant}{path}` (rewrite). Path-based access (`/coaching-studio/...`) works on any host (e.g. localhost).
4. For protected route keys, validates the Supabase session (`resolveProxyAuth`, refreshing cookies), loads the user's role and tenant, redirects to `/{tenant}/auth` (no session or wrong tenant) or `/{tenant}/dashboard` (role not allowed). Superadmins are exempt from the tenant match. Matrix in `AUTH_AND_ACCESS.md` §7.

Client-side tenant resolution (`src/lib/tenant/resolver.ts`): `NEXT_PUBLIC_TENANT_ID` / `NEXT_PUBLIC_STUDIO_TYPE`, else browser hostname. Each `app/{tenant}/layout.tsx` mounts `TenantProvider`, `BrandingProvider` and the bot widget; `TenantGate` renders "Under Construction" / offline states from the `tenants` row.

## 4. Route map (per studio, under `/{tenant}`)

Public: landing, `auth`, `programs`, `events`, `tools`, `view-profile/[profileId]`, `privacy-policy` (coaching also `terms-of-service`, `promote-coach`).
Proxy-guarded: `dashboard`, `manage-wallet`, `buy-coins`, `my-activities` (+ assessment launch/report), `manage-referrals`, `manage-users`, `manage-cohorts`, `assigned-activities`, `manage-programs`, `manage-events`, `manage-assessments`, `request-coins`.
UI-gated: `profile`, `messages`, `search`, `development-plan`, `manage-resources`, `create-program`, `create-event`, `assign-activity`, `activities`, `view-all-activities`.
Global: `/` (umbrella), `/admin` (superadmin portal), `/api/*`, `/test/*`.

## 5. Authentication (summary)

Email OTP (6–8 digits) or email + password; first OTP login forces creating a password (`password_set` metadata flag); "Forgot password" re-verifies via OTP then resets. After sign-in the client calls `POST /api/auth/session` to load/claim/register the profile in `public.users`. Roles: `superadmin`, `company`, `professional`, `individual`. Full detail: `AUTH_AND_ACCESS.md`.

## 6. Data layer

- **Document shim** `src/lib/db/firestore.ts`: `collection/doc/query/where/orderBy/limit/getDoc(s)/setDoc/updateDoc/addDoc/deleteDoc/getCountFromServer/onSnapshot/runTransaction/writeBatch` plus `serverTimestamp/increment/arrayUnion/arrayRemove/deleteField/Timestamp`. Collection names are camelCase and map to snake_case tables; known columns map to real columns, the rest live in a `data jsonb` column. Transactions/batches go through RPC `apply_writes` with optimistic version checks. `onSnapshot` polls every 15 s (no realtime subscription).
- Browser store: anon key + user session (RLS enforced). `adminDb` (`src/server/db.ts`): service role, server only.
- **Storage** `src/lib/db/storage.ts`: Firebase-style `ref/uploadBytes/getDownloadURL` over Supabase Storage; first path segment becomes the bucket (camel→kebab). Profile photos at `profiles/{tenant}/{uid}/profile.{ext}`. Buckets and policies: `DATABASE_SPECIFICATION.md`.
- Legacy: `src/services/firebase.ts` still initialises a Firebase app stub from `NEXT_PUBLIC_FIREBASE_*`; `firebase`/`firebase-admin` packages, `firestore.rules`, `storage.rules`, `firebase.json` and `tests/rules` remain from the old stack and are not part of runtime security.

## 7. Server functions and API

Trusted logic is exposed via `POST /api/fn/<name>` (registry `src/server/functions/index.ts`): wallet/treasury and referral rewards, lead/message unlocking, program/event/assessment writes, and superadmin seeds. Other server endpoints live under `src/app/api` (auth, admin, payments, AI, bot, mail, cron). Catalogue with auth levels: `API_AND_SERVER_FUNCTIONS_REFERENCE.md`.

## 8. Scheduled jobs and email

- Cron: `vercel.json` schedules `GET /api/cron/notifications` daily at `0 2 * * *` UTC, authenticated with `CRON_SECRET`. Jobs: bot hero, promotion and listing expiry reminders (3 and 1 day), deduped via `notification_dispatch_markers`, logged in `notification_logs`.
- Email: Resend (`RESEND_API_KEY`). Used by managed-user welcome mail, assignment/referral mail (`services/mail.service.ts` with tenant `mail_config`/`mailTemplates`), cron reminders and `/api/mail/send`. Coaching Studio sends from the verified `coachingstudio.in` domain.
- Supabase Auth OTP emails are sent by Supabase (configure SMTP/templates in the Supabase dashboard).

## 9. Environment variables (names only)

| Group | Names |
|---|---|
| Supabase | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` |
| Tenant / env | `NEXT_PUBLIC_TENANT_ID`, `NEXT_PUBLIC_STUDIO_TYPE`, `APP_ENV`, `NEXT_PUBLIC_APP_ENV` |
| Mail / cron | `RESEND_API_KEY`, `CRON_SECRET` |
| Payments | `RAZORPAY_MODE`, `RAZORPAY_{LIVE\|TEST}_API_KEY`, `RAZORPAY_{LIVE\|TEST}_KEY_SECRET`, per-tenant variants, `NEXT_PUBLIC_RAZORPAY_KEY_ID` |
| AI / bot | `GROQ_API_KEY`, `GROQ_CA_CERT_PATH`, `HTTP_PROXY`, `HTTPS_PROXY`, `ELEVEN_LAB_AGENT` |
| Diagnostics | `TELEGRAM_TOKEN`, `TELEGRAM_CHAT_ID` |
| Legacy | `NEXT_PUBLIC_FIREBASE_*`, `FIREBASE_ADMIN_*` |

Secrets are never exposed through `NEXT_PUBLIC_*`. Local development uses `.env.local`.

## 10. Testing and tooling

`npm test` (vitest), Playwright e2e, `npx tsc --noEmit`, `npm run build`. Types for tables are generated by `scripts/gen-db-schema.mjs` into `src/lib/db/schema.generated.ts`. Tests under `tests/rules` target the old Firestore emulator and are outdated.
