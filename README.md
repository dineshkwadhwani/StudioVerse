# StudioVerse

StudioVerse is a multi-tenant platform with three studio experiences on one shared codebase:

- Coaching Studio
- Training Studio
- Recruitment Studio

Stack: Next.js 16 (App Router, TypeScript), React 19, **Supabase** (Postgres + RLS, Auth, Storage), Resend (mail), Razorpay (payments), Vercel (hosting + cron).

## Documentation

Start at [`docs/README.md`](docs/README.md). Quick links:

- [Architecture overview](docs/01-architecture/ARCHITECTURE_OVERVIEW.md)
- [Codebase context](docs/00-agent-context/CODEBASE_CONTEXT.md)
- [Quick reference](QUICK_REFERENCE.md) · [Diagrams](ARCHITECTURE_DIAGRAMS.md) · [Architecture research](RESEARCH_CODEBASE_ARCHITECTURE.md)
- Agent rules: [CLAUDE.md](CLAUDE.md), [AGENTS.md](AGENTS.md)

Pre-Supabase docs: `docs/_archive/pre-supabase-2026-12/` (historical intent only; code is truth).

## Architecture in brief

- Routes: `src/app/<studio-id>/…` (e.g. `/coaching-studio/dashboard`) plus the global superadmin portal at `/admin`.
- Shared app-shell in `src/modules/*`; studio config in `src/tenants/*` and `src/config/*`; tenant resolution in `src/lib/tenant/*` and `src/proxy.ts`.
- Data access only through `src/services/*`, which use a Firestore-compatible shim (`src/lib/db/firestore.ts`) over Postgres.
- Trusted logic in `src/server/functions/*`, exposed at `/api/fn/<name>`.
- Schema, RLS and storage policies in `supabase/migrations/`.

## Local development

```bash
npm install
npm run dev
```

Checks:

```bash
npx tsc --noEmit
npm run lint
npm run build
npm test
```

## Environment variables (names only)

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public Supabase client config |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only privileged client |
| `SUPABASE_CONNECTION_STRING` | Pooler URL for schema scripts (direct DB host is IPv6-only) |
| `NEXT_PUBLIC_TENANT_ID` / `NEXT_PUBLIC_STUDIO_TYPE` | Tenant override (`coaching` \| `training` \| `recruitment`) |
| `RESEND_API_KEY` | Email (also set in Vercel) |
| `RAZORPAY_MODE`, `RAZORPAY_<STUDIO>_<LIVE\|TEST>_{API_KEY,KEY_SECRET}` | Per-studio payments |
| `GROQ_API_KEY` | AI features |
| `GROQ_MODEL` | Optional shared bot and assessment model; defaults to `llama-3.3-70b-versatile` |
| `CRON_SECRET` | Protects `/api/cron/notifications` |

Never commit or print secret values.

## Auth notes

- Supabase email OTP and password sign-in. Supabase sends 8-digit codes unless *Email OTP Length* is set to 6; the UI accepts 6–8 digits.
- Superadmins sign in at `/admin` (not through a studio login).
- Auth emails use Resend SMTP on `thestudioverse.in`.
- A superadmin can be created with `scripts/bootstrap-superadmin.mjs`.

## Database

Apply SQL files in `supabase/migrations/` to the project database, then refresh the typed column map:

```bash
node scripts/gen-db-schema.mjs
```

The Supabase CLI is not configured in this repo (no `supabase/config.toml`).

## Legacy

`functions/`, `firestore.rules`, `storage.rules`, `firebase.json`, `scripts/reset-firestore-test.mjs` and `tests/rules/*` are remnants of the Firebase backend and are not used at runtime. `scripts/migrate-firestore.mts` is the one-off ETL that moved data to Supabase.
