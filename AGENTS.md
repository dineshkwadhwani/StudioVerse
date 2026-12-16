<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# StudioVerse agent guide

StudioVerse is a multi-tenant Next.js 16 platform (Coaching, Training, Recruitment studios) on **Supabase** (Postgres + RLS, Auth, Storage). Code is truth; pre-Supabase docs live in `docs/_archive/pre-supabase-2026-12/`.

## Start here

- `docs/README.md` — documentation index
- `docs/00-agent-context/CODEBASE_CONTEXT.md` — module map, DB shim, server functions, auth, gotchas
- `docs/01-architecture/ARCHITECTURE_OVERVIEW.md` — architecture
- `CLAUDE.md` — rules and allowed commands

## Layout

`src/app` routes · `src/modules` features · `src/services` data access (Firestore-compatible shim `src/lib/db/firestore.ts` over Postgres) · `src/server/functions` trusted logic at `/api/fn/<name>` · `src/tenants` + `src/config` studio config · `src/proxy.ts` tenant/role routing · `supabase/migrations` schema + RLS.

## Rules

- No DB access from React components; keep secrets server-side and never print them.
- Studio differences go in config; roles are `superadmin`, `company`, `professional`, `individual`. Superadmins use `/admin`.
- Check with `npx tsc --noEmit`, `npm run build`, `npm test`.
- Don't edit `src/` when the task is documentation-only; don't resurrect the legacy `functions/`, `firestore.rules` or emulator tests.
