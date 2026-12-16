# StudioVerse — Codebase Context (Supabase era)

Single source of truth for how the code is organised today. **Code is truth**; pre-migration docs live in `docs/_archive/pre-supabase-2026-12/` and describe intent only.

## 1. Stack

- Next.js 16 (App Router, Turbopack dev), React 19, TypeScript.
- Backend: **Supabase** — Postgres + RLS, Auth (email OTP + password), Storage. The former Firebase backend was migrated (Phases 0–6 done).
- Server logic: Next.js route handlers + `src/server/functions/*` (replaces Firebase Cloud Functions).
- Mail: Resend. Payments: Razorpay (per-studio keys). AI: Groq. Deploy: Vercel (`vercel.json` has the notifications cron).
- Legacy leftovers still in the repo: `functions/` (old Firebase Functions), `firestore.rules`, `storage.rules`, `firebase.json`, `scripts/reset-firestore-test.mjs`, `tests/rules/*` (emulator-based). They are not part of the runtime path; do not extend them. Root `tsconfig.json` excludes `functions/` from the Next.js build; the legacy directory has its own TypeScript configuration.

## 2. Layout and module map

| Path | Role |
|---|---|
| `src/app/` | Routes/layouts. `[studio]` folders: `coaching-studio`, `training-studio`, `recruitment-studio`; global `admin` (superadmin portal); `api/*` |
| `src/modules/` | Feature modules: activities, admin, app-shell, assessments, assignments, auth, bot, coaching-studio, cohorts, dashboard, development, events, landing, messages, profile, programs, referrals, resources, search, tenant, tools, users, wallet |
| `src/services/*.service.ts` | All data access (~45 services). The only layer allowed to talk to the DB |
| `src/hooks/` | Hooks only (`useTenant`, `useTenantByContext`, `useTenant{Development,Referrals,Search}Config`, `useClickOutside`) |
| `src/lib/db/` | Firestore-compatible shim over Postgres (`firestore.ts`), callable shim (`functions.ts`), storage shim (`storage.ts`), generated column map (`schema.generated.ts`) |
| `src/lib/supabase/` | `client.ts` (browser), `server.ts`, `admin.ts` (service role, server only), `proxy.ts` (session refresh) |
| `src/lib/auth/` | `client.ts` (Firebase-shaped `auth`, `onAuthStateChanged`, `signOut`), `server.ts` (request auth, role checks), `types.ts` (`StudioRole`) |
| `src/lib/tenant/` | Tenant resolution (`resolver.ts`, `routing.ts`), branding, assets, SEO, context |
| `src/server/functions/` | Trusted handlers: `wallets`, `messaging`, `content`, `admin`; registry in `index.ts`, error type `FnError` in `types.ts` |
| `src/server/` | `auth-admin.ts` (`ensureAuthUserByEmail`, `deleteAuthUser`), `db.ts`, `notifications/`, `seed-data/` (taxonomy xlsx) |
| `src/tenants/<studio>/` | Authenticated studio config + `notification-templates.json`; `src/tenants/index.ts` exports `TENANT_CONFIGS` |
| `src/config/` | `studio.ts`, `studios/*.config.ts`, `seeds.config.ts` (seed script catalogue), `competency-templates.ts` |
| `src/proxy.ts` | Next 16 proxy (formerly middleware): tenant routing, role matrix, `/admin` as global path |
| `supabase/migrations/` | `20260101000001`…`08`: core tables, RLS, storage, grants, auth claim/invitation, wallet tx support, return-debits trigger, `tenants.data` |
| `scripts/` | `gen-db-schema.mjs`, `migrate-firestore.mts` (ETL), `bootstrap-superadmin.mjs`, `seed-languages.mjs`, `build-bot-knowledge.mjs` |

Landing content lives in `src/modules/landing`/studio landing configs and is kept separate from authenticated app-shell config (`src/tenants`, `src/config/studio.ts`).

## 3. Data layer: the Firestore-compat shim

`src/lib/db/firestore.ts` exposes `collection/doc/getDoc/getDocs/query/where/orderBy/limit/setDoc/updateDoc/addDoc/deleteDoc/onSnapshot/writeBatch/runTransaction/serverTimestamp/Timestamp` over Postgres, so services kept their document-style code.

- Each table = typed columns + `data jsonb` overflow. Fields without a matching column go into `data`.
- camelCase in code ↔ snake_case in SQL. Column kinds come from `schema.generated.ts` (regenerate with `node scripts/gen-db-schema.mjs`; needs `SUPABASE_CONNECTION_STRING`).
- `FIELD_ALIASES` / `PRIMARY_KEY_OVERRIDES` handle renames (e.g. `earning_packages` primary key is `tenant_id`).
- **Tenants gotcha:** Postgres has only `id`/`name`; the shim aliases `tenantId`↔`id` and `tenantName`↔`name` (`FIELD_ALIASES.tenants`, and `rowToDoc` re-adds both on read). Extra tenant fields live in `tenants.data jsonb` (migration 08), e.g. per-tenant `notificationSettings`.
- Transactions/batches are atomic through the `apply_writes` RPC.
- Treasury wallets are per tenant with id `treasury::<tenantId>` (`buildTenantTreasuryWalletId`); credits debit the treasury and auto-top it up when short.
- `src/services/firebase.ts` is only a facade exporting empty `db`/`storage`/`functions` handles accepted by the shim. Do not initialise Firebase for data.
- Storage shim (`storage.ts`): first path segment selects the bucket (camelCase → kebab-case); paths otherwise keep the Firebase layout. Private URLs are long-lived signed URLs.
- Trust is enforced by **RLS** (`20260101000002_rls.sql`), not by the shim. Many policies are intentionally permissive (Firestore parity); wallet hardening via RPCs is an open item.

## 4. Server functions

- Client calls `httpsCallable(functions, "name")` from `@/lib/db/functions` → `POST /api/fn/<name>` with a bearer token and `{data}` body; responses `{data}` or `{error:{code,message}}`.
- Handlers are registered in `src/server/functions/index.ts` (wallets, messaging incl. `sendIntroMessage`/`unlockLead`/`unlockMessage`, content for programs/events/assessments, admin seeds). Errors use `FnError` codes (`unauthenticated`, `permission-denied`, `invalid-argument`, …) mapped to HTTP status.
- `returnDebitsToTreasury` is now a Postgres trigger (migration 07); lead/message unlock relies on it for the treasury credit.
- Other API routes: `/api/auth/{session,register}`, `/api/admin/{tenants,users}`, `/api/users/create-scoped`, `/api/assessments/*`, `/api/bot/*`, `/api/mail/send`, `/api/payments/razorpay`, `/api/public-profile/[tenantId]`, `/api/cron/notifications` (protected by `CRON_SECRET`, runs `0 2 * * *`), `/api/test/*` (diagnostics).

## 5. Auth

- Supabase Auth: **email OTP and password**. The studio modal (`LoginRegisterModal`) defaults to password, with `set-password` and `login-email` (code flow, also used for forgot-password) phases. `SuperAdminPortal` has the same pair plus a set-password gate.
- `password_set` is stored in `user_metadata`; passwords live in `auth.users`. Min length 8 (`MIN_PASSWORD_LENGTH` in `auth.service.ts`).
- **OTP length:** Supabase sends 8 digits unless *Email OTP Length* is set to 6 (Authentication → Providers → Email). The UI accepts 6–8 digits; never hard-code "6-digit" copy.
- Rate limit: the Supabase email limit surfaces as "Too many attempts" (`friendlyAuthError`). Password login avoids it.
- Profile row `users.id` = `auth.users.id` (`legacy_firebase_uid` keeps the old uid). `/api/auth/session` bootstraps the profile and calls the `claim_invitation` RPC.
- SMTP: Resend on `thestudioverse.in` (auth mail). App mail (`mail.service`, `/api/mail/send`) still uses the `coachingstudio.in` domain.

## 6. Roles and routing

- Internal roles (stable): `superadmin`, `company`, `professional`, `individual`. Labels vary per studio via config.
- Studio dashboards accept only company/professional/individual. **Superadmins use `/admin`** (global, no studio prefix; `/coaching-studio/admin` is a 404). `LoginRegisterModal` signs a superadmin out of a studio login and links to `/admin`.
- Superadmin profile: `user_type='superadmin'`, `tenant_id='platform'` (not a row in `tenants`).
- Route access matrix lives in `src/proxy.ts` (`manage-*`, `assigned-activities`, `request-coins`, etc.).
- Tenant resolution order: `NEXT_PUBLIC_TENANT_ID` → `NEXT_PUBLIC_STUDIO_TYPE` (`coaching|training|recruitment`) → host/domain match.

## 7. Seeding and competency frameworks

- Seeds are server functions (`src/server/functions/admin`): `seedLanguages`, `seedCompetencies`, `seedCreditPackages`, `seedListingPackages`, `seedPromotionPackages`, `seedBotPackages`, `seedLeadPackages`, `seedEarningPackages`. Taxonomy workbook imports use the superadmin-only `/api/admin/taxonomy` route and are tenant-scoped. Catalogue for the UI: `src/config/seeds.config.ts`; UI: superadmin seed page (`SeedDataPage`). See `SEED_CONTEXT.md`.
- Competency templates: `src/config/competency-templates.ts` (`COMPETENCY_TEMPLATES`, 5 templates). Seeded per tenant with id `${tenantId}__<template-id>`. The tenant form offers the templates even before seeding and, on save, calls `seedCompetencies(tenantId)` and re-keys the chosen id.

## 8. Config / env (names only)

`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_CONNECTION_STRING` (pooler URL; the direct host is IPv6-only), `RESEND_API_KEY`, `GROQ_API_KEY`, `RAZORPAY_MODE` + `RAZORPAY_<STUDIO>_{LIVE|TEST}_{API_KEY|KEY_SECRET}` (studio = `COACHING_STUDIO`, `TRAINING_STUDIO`, `RECRUITMENT_STUDIO`), `CRON_SECRET`, `NEXT_PUBLIC_TENANT_ID`, `NEXT_PUBLIC_STUDIO_TYPE`, Telegram/ElevenLabs keys. `FIREBASE_*` vars remain only for the ETL script. Never print or commit values.

`next.config.ts` `images.remotePatterns` allows the Supabase Storage host derived from `NEXT_PUBLIC_SUPABASE_URL` (`/storage/v1/object/**`) plus the legacy Firebase host. A new image host ⇒ add it there or `next/image` throws at runtime.

## 9. Dev commands

```bash
npm run dev            # Turbopack dev server
npm run build          # production build (all studios)
npx tsc --noEmit       # type check
npm test               # vitest (unit; tests/rules need the Firebase emulator and are legacy)
npm run sanity         # Playwright e2e
node scripts/gen-db-schema.mjs        # regenerate src/lib/db/schema.generated.ts
npx tsx --tsconfig tsconfig.json scripts/migrate-firestore.mts [--apply]   # one-off ETL
```

Migrations: SQL files in `supabase/migrations/` are applied directly against `SUPABASE_CONNECTION_STRING` (no `supabase/config.toml`, so the Supabase CLI `db push` is not configured). After a schema change, regenerate `schema.generated.ts`.

## 10. Gotchas and lessons

- Never run the ETL with `--skip-storage` together with `--apply`: it rewrites migrated URLs back to Firebase ones.
- When a tenant field is "undefined" after edit, check the alias/`data jsonb` mapping before touching the UI.
- Frameworks/packages are per tenant; an empty dropdown on tenant create is expected until seeded — the form falls back to the templates.
- Denormalised ownership fields (`company_id`, `professional_id`, `added_by_user_id` on `cohort_members`) were added later. Legacy rows may lack them, so the delete policy explicitly allows `company_id is null` for companies (already in RLS). Any new policy or cohort-save logic (`cohorts.service.ts` deletes old members then re-creates them) must tolerate NULLs, otherwise saving a cohort fails with a permission error.
- Storage buckets (migration 03): `profiles` (owner write), `tenants`, `bot-hero-packages`, `promotion-packages`, `listing-packages` (authenticated read, superadmin write), `assessments`, `coin-packages` (public read, superadmin write), and `programs`, `events` (public read, any signed-in write, so company/professional users can upload thumbnails — keep it that way).
- Reference data is consolidated per tenant: `earning_packages` (credit, listing, bot packages; lead fees stay in `tenants.lead_config`) and a single `languages` set. Service helpers `list*FromEarning(tenantId)` fall back to the older per-collection tables.
- `/api/test/*` routes and `src/app/test`, `datastoretest.tsx`, `page-database-test.tsx` are diagnostics, not product.
- Keep `src/` free of Firebase *runtime* use; Firebase-shaped names (`httpsCallable`, `getDocs`) are compatibility APIs.
