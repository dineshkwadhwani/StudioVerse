# CLAUDE.md — StudioVerse

<!-- markdownlint-disable MD013 -->

This repository powers **StudioVerse**: one shared codebase, multiple studios, tenant-aware routing, shared app-shell, Supabase backend (Postgres + RLS, Auth, Storage), and Vercel deployment.

## Read this first

Before making code changes, read:

- `docs/README.md` (documentation index)
- `docs/01-architecture/ARCHITECTURE_OVERVIEW.md`
- `docs/00-agent-context/CODEBASE_CONTEXT.md` (module map, DB shim, gotchas)
- The relevant epic in `docs/03-product-epics/markdown/` (E0–E18) and story in `docs/04-technical-stories/markdown/`
- `docs/05-deployment/` for runbooks

Code is truth. Pre-Supabase docs are in `docs/_archive/pre-supabase-2026-12/` (intent only).

## Core project model

- StudioVerse is one repo, one shared app-shell, multiple studio deployments.
- Current studios: Coaching, Training, Recruitment.
- Prefer shared code over duplication.
- Use configuration for studio differences whenever possible.
- Keep landing-page config separate from authenticated app-shell config.

## Architecture rules

- `src/app/` = routes and layouts.
- `src/modules/` = feature modules.
- `src/services/` = all data access (via the Firestore-compatible shim in `src/lib/db/firestore.ts` over Supabase Postgres).
- `src/hooks/` = hooks only.
- `src/tenants/` and `src/config/studio.ts` = authenticated studio config.
- `src/modules/landing/` and `src/services/landing-content.service.ts` (tenant `landing_config`) = landing page content only.
- `src/server/functions/` = trusted server-side business logic, served at `/api/fn/<name>` (the `functions/` folder is legacy Firebase code).
- `supabase/migrations/` = schema, RLS and storage policies.
- `/admin` = superadmin portal (global route, not under a studio).
- `src/proxy.ts` and `src/lib/tenant/` handle tenant routing and resolution.

## Non-negotiable rules

- Do not access the database directly from React components.
- Keep sensitive logic in server functions (`src/server/functions`) when trust matters; enforce access with RLS.
- Always enforce studio-type and role isolation.
- Never mix landing copy with authenticated app-shell behavior.
- Use typed constants instead of string literals where possible.
- Keep Supabase usage contained in `src/lib/{db,supabase,auth}`, services and server code; never use the service-role key client-side.
- Do not leak raw backend errors to the UI.

## Role model

Use these stable internal roles:

- `superadmin`
- `company`
- `professional`
- `individual`

UI labels may vary by studio via config, but internal role identifiers stay stable.

## Environment rules

- Local development uses `.env.local` (Supabase URL/anon/service-role keys, `SUPABASE_CONNECTION_STRING`, Resend, Razorpay per studio, `CRON_SECRET`).
- Never expose secrets in client code or print them.
- Use `NEXT_PUBLIC_*` only for safe public values.
- Keep studio type separate from environment type.

## Build quality

Generated code should be:

- typed
- modular
- config-driven
- service-oriented
- security-aware
- build-safe across all studios

## Current implementation baseline

- Backend is Supabase (Phases 0–6 of the Firebase migration complete). Auth: email OTP (6–8 digits) + password; superadmins sign in at `/admin`.
- Tenants: app code uses `tenantId`/`tenantName`; Postgres has `id`/`name` and extras in `tenants.data jsonb` (shim aliases them).
- Auth email uses Resend on `thestudioverse.in`; app mail (`/api/mail/send`) still uses `coachingstudio.in`. `RESEND_API_KEY` must be set in Vercel too.
- Per-studio Razorpay keys via `RAZORPAY_<STUDIO>_<LIVE|TEST>_*` env naming.
- Seeding runs through `src/server/functions/admin`; competency templates live in `src/config/competency-templates.ts`.

For details and gotchas, see `docs/00-agent-context/CODEBASE_CONTEXT.md`.

## Allowed commands

The following commands are pre-approved and should run without prompting:

- `npx tsc --noEmit` — TypeScript type-checking
- `npm run build` — Production build
- `npm run dev` — Start dev server
- `npm test` — Run tests

Schema changes: add a SQL file in `supabase/migrations/` and apply it against `SUPABASE_CONNECTION_STRING`; then run `node scripts/gen-db-schema.mjs`. The Supabase CLI (`npx supabase db push`) is not configured in this repo (no `supabase/config.toml`), so don't assume it.

## Working style

When implementing something new:

1. Reuse shared code if possible.
2. Put studio variation in config.
3. Keep UI separate from data access.
4. Put trusted logic in server functions and RLS.
5. Validate tenant and role boundaries.
6. Preserve type safety and repository conventions.
