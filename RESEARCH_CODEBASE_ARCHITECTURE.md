# StudioVerse — Codebase Architecture Research (condensed)

<!-- markdownlint-disable MD013 -->

Condensed analysis of how the codebase works after the Firebase → Supabase migration. The earlier 960-line Firebase-era research is archived at `docs/_archive/pre-supabase-2026-12/root-RESEARCH_CODEBASE_ARCHITECTURE.md`. See also [`docs/00-agent-context/CODEBASE_CONTEXT.md`](docs/00-agent-context/CODEBASE_CONTEXT.md) and [`ARCHITECTURE_DIAGRAMS.md`](ARCHITECTURE_DIAGRAMS.md).

## 1. Summary

One Next.js 16 codebase serves three studios (Coaching, Training, Recruitment). Differences are configuration; behaviour is shared via `src/modules`. Supabase provides Postgres with RLS, Auth and Storage. Services still use a document-style API through a Firestore-compatible shim, which let ~45 services move off Firebase without rewrites.

## 2. Layers and responsibilities

| Layer | Path | Responsibility |
|---|---|---|
| Routing | `src/proxy.ts`, `src/app` | Tenant resolution, rewrites, role matrix, `/admin` as global path |
| UI | `src/modules`, `src/app` | Presentational pages and components per feature |
| Services | `src/services` | Only data-access layer; validation and mapping |
| DB shim | `src/lib/db` | Firestore-style API → Postgres, storage and callable shims |
| Platform libs | `src/lib/{supabase,auth,tenant,payments,notifications,ai}` | Clients, session, tenant branding, integrations |
| Server logic | `src/server/functions`, `src/app/api` | Trusted handlers; service-role access; cron |
| Persistence | `supabase/migrations` | Tables, RLS, storage policies, triggers, RPCs |

## 3. Multi-tenancy

- Tenant id = studio slug (`coaching-studio`, `training-studio`, `recruitment-studio`). Resolution: env override → studio type → host/domain (`src/lib/tenant/resolver.ts`, `routing.ts`).
- Static studio config in `src/tenants/*` and `src/config/studios/*`; dynamic tenant settings in the `tenants` table (typed config columns + `data jsonb`). App code sees `tenantId`/`tenantName`; the shim maps them to `id`/`name`.
- Records may be scoped to a primary `tenantId` plus secondary `tenantIds`.
- White-label: branding tokens, assets and SEO resolved per tenant (T5 complete).

## 4. Data model highlights

Users (keyed by `auth.users.id`, role + company/professional associations), wallets and transactions (per-tenant treasury), cohorts / members / assignments, programs, events, assessments (+ questions, attempts, reports), development plans, referrals, messages and lead unlocks, packages (credit, listing, promotion, bot, earning), taxonomy (categories), languages, competency frameworks, notification logs, audit logs. All in `20260101000001_core_tables.sql`.

## 5. Authorisation model

- Four roles: `superadmin`, `company`, `professional`, `individual`; helper functions in schema `app` are used by RLS.
- RLS is mostly Firestore-parity (many permissive read/insert policies; scoped update/delete). Wallet hardening via RPC is a planned follow-up.
- Server functions authenticate the bearer token and check role before using the service-role client.
- Route-level access is a UX layer in `src/proxy.ts`, never the only control.

## 6. Authentication

Email OTP (6–8 digits depending on Supabase config) and password; `password_set` flag in `user_metadata`. `/api/auth/session` bootstraps the profile and claims invitations (`claim_invitation` RPC). Superadmin uses the `/admin` portal and the `platform` tenant id.

## 7. Server functions

`POST /api/fn/<name>` → `functionRegistry` (`wallets`, `messaging`, `content`, `admin`). Shared `FnError` codes map to HTTP statuses. Client side uses `httpsCallable` from the compat module. Notifications run from `/api/cron/notifications`.

## 8. Findings and risks

1. Shim hides SQL: filter/order support is a subset of Firestore; check `firestore.ts` before using new query forms.
2. Permissive RLS on wallets and several tables relies on server functions for correctness.
3. Mixed mail domains (`thestudioverse.in` for auth, `coachingstudio.in` for app mail).
4. Legacy Firebase files and packages remain (`functions/`, rules files, emulator tests, `firebase` dependencies).
5. Diagnostic routes/pages (`/api/test/*`, `src/app/test`, `datastoretest.tsx`) should not ship as product surface.
6. Tenant field aliasing and `data jsonb` overflow are easy to break; always read through the shim.

## 9. Recommended next steps

Harden wallet RLS; unify mail domain; remove Firebase leftovers; add Supabase-based integration tests to replace emulator rule tests; document runbooks under `docs/05-deployment/` for Supabase.
