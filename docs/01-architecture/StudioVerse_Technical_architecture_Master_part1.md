# StudioVerse Technical Architecture — Part 1: Frontend

Companion: `ARCHITECTURE_OVERVIEW.md`, Part 2 (backend), `AUTH_AND_ACCESS.md`.

## 1. Stack

Next.js 16 App Router, React, TypeScript, CSS (global tokens in `src/app/globals.css`), `@supabase/ssr` + `@supabase/supabase-js`, zod validation, vitest + Playwright. Next 16 uses `src/proxy.ts` (not `middleware.ts`).

## 2. `src/app` routing

- `/` — StudioVerse umbrella landing (redirects by host, lists studios).
- `/{coaching,training,recruitment}-studio/` — each has `layout.tsx` (`TenantProvider` + `BrandingProvider` + bot widget + SEO metadata via `buildTenantMetadata`) and `page.tsx` (`TenantGate` + `LandingPage`).
- Studio pages: `auth`, `dashboard`, `profile`, `programs`, `events`, `tools`, `activities`, `view-all-activities` (and `[tenantId]/view-all-activities`), `assign-activity`, `assigned-activities`, `my-activities` (+ `assessment-launch/[assignmentId]`, `assessment-report/[assignmentId]`), `manage-{users,cohorts,programs,events,assessments,wallet,referrals,resources}`, `create-program`, `create-event`, `buy-coins`, `request-coins`, `messages`, `search`, `development-plan`, `view-profile/[profileId]`, `privacy-policy`; coaching only: `terms-of-service`, `promote-coach`.
- `/admin` — superadmin portal; `/test/*` — dev utilities; `/api/*` — see the API reference.
- Tenant domains are rewritten to `/{tenant}/…` by `src/proxy.ts`.

## 3. Modules (`src/modules`)

`activities` (role menu `config/menuConfig.ts`, activity lists), `admin` (SuperAdminPortal), `app-shell` (authenticated shell/layout/nav), `assessments`, `assignments`, `auth` (LoginRegisterModal, AuthPage), `bot` (chat widget), `coaching-studio` (coaching-specific pages; `menuConfig` re-export), `cohorts`, `dashboard`, `development`, `events`, `landing`, `messages`, `profile`, `programs`, `referrals`, `resources`, `search`, `tenant` (TenantProvider, TenantGate, branding), `tools`, `users`, `wallet`.

Guidelines: modules hold presentation and feature orchestration; no Firestore/Supabase calls in components; shared behaviour goes to `services`, `hooks`, `lib`.

## 4. Services (`src/services`)

All reads/writes go through `*.service.ts` using the shim (`@/lib/db/firestore`) or `httpsCallable` / fetch to API routes. Domains: admin-users, assessments, assignment, audit-log, auth, botHero, categories, cohorts, coinOrders, coinPackages, competencies, development-plans, earningPackages, events, guestLog, invitations, landing-content, languages, lead-config, leads, listingPackages/Requests, mail, manage-users, messages, notification*, profile, programs, promotionPackages, referral, search, tenant-competency, wallet and others. `auth.service.ts` wraps Supabase Auth (OTP, password, bootstrap, register). Errors are mapped to friendly messages; raw backend errors are not shown.

`src/services/firebase.ts` is a legacy stub exporting placeholder `db`/`storage`/`functions` handles for the shim.

## 5. Hooks and context

Hooks (`src/hooks`): `useClickOutside`, `useTenant`, `useTenantByContext` (reads `tenants` by `root_context`), `useTenantDevelopmentConfig`, `useTenantReferralsConfig`, `useTenantSearchConfig`. Providers: `TenantProvider` (tenant config), `BrandingProvider` (CSS custom properties). Auth state: `src/lib/auth/client.ts` (`auth.currentUser`, `onAuthStateChange`). Session summary cached in `sessionStorage` keys `cs_uid, cs_profile_id, cs_role, cs_name, cs_email, cs_phone`.

## 6. Configuration

- `src/tenants/{id}.ts` + `index.ts` (`TENANT_CONFIGS`, `getTenantConfigById`): branding, roles labels, domains, feature flags, wallet defaults, legal paths, mail templates, bot config, landing content. Type: `src/types/tenant.ts`. Details in `WHITE_LABEL_FOUNDATION.md`.
- `src/config/competency-templates` (seeded competencies); `src/config/studios/*` is legacy/unused.
- Landing content comes from `TenantConfig.landingContent` plus `landing-content.service.ts` (promoted programs/tools/events). There is no `modules/marketing` or `content.config.ts`.
- Constants: `src/constants/{wallet,notifications}.ts`; types in `src/types`.

## 7. Role-based UI

Roles `superadmin | company | professional | individual`; labels from tenant config. `getRoleMenuItems/Groups` build menus and respect tenant flags (search, referrals, development plan, events, aiCoach). Proxy-level route guards are listed in `AUTH_AND_ACCESS.md`; other pages gate in UI and rely on RLS for data safety.

## 8. Client data behaviours

- Realtime: `onSnapshot` polls every 15 s.
- Uploads: `lib/db/storage.ts` (profile photos at `profiles/{tenant}/{uid}/profile.{ext}`).
- Server calls: `httpsCallable(functions, "name")` posts to `/api/fn/name`.
- Validation: `src/lib/validation/{event,profile,program}.schema.ts` (client) mirrored by server zod schemas.
