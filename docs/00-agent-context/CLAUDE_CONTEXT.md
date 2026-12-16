# Claude Context — StudioVerse

Working brief for Claude-style agents. Deep detail: [CODEBASE_CONTEXT.md](CODEBASE_CONTEXT.md). Seeds: [SEED_CONTEXT.md](SEED_CONTEXT.md). Rules summary: root `CLAUDE.md`.

## What this is

One Next.js 16 codebase serving multiple studios (Coaching, Training, Recruitment) on a **Supabase** backend (Postgres + RLS, Auth, Storage), deployed on Vercel. Firebase has been retired from the runtime path; docs from that era are in `docs/_archive/pre-supabase-2026-12/` (intent only — code wins).

## Read order

1. `docs/01-architecture/ARCHITECTURE_OVERVIEW.md`
2. `docs/00-agent-context/CODEBASE_CONTEXT.md`
3. The epic/story you are implementing: `docs/03-product-epics/markdown/E*.md`, `docs/04-technical-stories/markdown/T*.md`
4. `docs/05-deployment/` for runbooks; `docs/06-quality-testing/` for test packs

## Mental model

- UI (`src/modules`, `src/app`) → services (`src/services`) → DB shim (`src/lib/db/firestore.ts`) → Supabase. Trusted logic → `src/server/functions` via `/api/fn/<name>`.
- Authorisation = RLS + server-function role checks, never client checks alone.
- Studio differences = config (`src/tenants`, `src/config/studios`), not forked code. Landing content stays separate from app-shell config.
- Roles: `superadmin` (only via `/admin`), `company`, `professional`, `individual`.

## Rules that bite

- No DB access from React components; no service-role key outside server code.
- Do not leak raw backend errors to the UI (use `friendlyAuthError` / `FnError` codes).
- Tenants: use `tenantId`/`tenantName` in app code; Postgres columns are `id`/`name` (shim aliases them); extras go in `tenants.data`.
- Auth UI must accept 6–8 digit OTPs.
- New image host → `next.config.ts` `remotePatterns`.
- Before Next.js code, read the relevant guide in `node_modules/next/dist/docs/` (Next 16 differs from older versions; `src/proxy.ts` replaces middleware).

## Commands

`npm run dev`, `npm run build`, `npx tsc --noEmit`, `npm test`, `npm run sanity`. Schema map: `node scripts/gen-db-schema.mjs`.

## Open items

- Harden wallet RLS (currently permissive for Firestore parity) with RPCs.
- App mail still uses `coachingstudio.in`; auth mail uses `thestudioverse.in`.
- Legacy Firebase artefacts (`functions/`, `firestore.rules`, emulator rule tests) await removal.
- Rotate any API key ever exposed in chat/logs.
