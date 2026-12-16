# Copilot Context — StudioVerse

Condensed working context for GitHub Copilot. Full detail: [CODEBASE_CONTEXT.md](CODEBASE_CONTEXT.md). Repo instructions: `.github/copilot-instructions.md`.

## Project identity

StudioVerse is the umbrella multi-tenant platform; Coaching Studio, Training Studio and Recruitment Studio are tenant experiences. Use "StudioVerse" for platform references and "Coaching Studio" only for the coaching tenant. Never use "CoachingVerse".

## Doc priority

1. `docs/00-agent-context/COPILOT_CONTEXT.md` (this file) and `CODEBASE_CONTEXT.md`
2. `docs/01-architecture/ARCHITECTURE_OVERVIEW.md`
3. `docs/01-architecture/StudioVerse_Technical_architecture_Master_part1.md` / `..._part2.md`
4. `docs/02-specifications/StudioVerse_Executive_Product_Document_v2.md`
5. `docs/04-technical-stories/markdown/Technical_stories_Master.md`
6. Epics `docs/03-product-epics/markdown/E0–E18.md`, technical stories `docs/04-technical-stories/markdown/T0–T5.md`

Pre-Supabase material: `docs/_archive/pre-supabase-2026-12/` (intent only). Where docs and code disagree, code wins; flag the gap.

## Backend in one paragraph

Supabase Postgres with RLS (`supabase/migrations`), Supabase Auth (email OTP + password), Supabase Storage buckets. Services in `src/services` use the Firestore-compatible shim `src/lib/db/firestore.ts` (typed columns + `data jsonb`, camelCase↔snake_case). Trusted logic runs in `src/server/functions/{wallets,messaging,content,admin}`, called via `httpsCallable` → `/api/fn/<name>`. Cron: `/api/cron/notifications`. Mail: Resend. Payments: Razorpay with per-studio keys (`RAZORPAY_<STUDIO>_<LIVE|TEST>_*`).

## Feature status (code)

- Multi-tenant routing and white-labelling (T5) — complete; no coaching-specific defaults in shared code.
- Superadmin portal `/admin`: tenant CRUD, users, seed data, competency framework selection, password + OTP login.
- Taxonomy (categories/sub-categories/topics) scoped per tenant; languages; earning packages consolidated per tenant.
- Search and messaging (E16): role-aware universal search, intro messages, lead unlocking via server functions.
- Development plans (E18), cohorts, assignments, assessments, programs, events, referrals, wallet/coins, notifications.

## Do / don't

- Do keep modules under `src/modules/<feature>`, data access in services, hooks in `src/hooks`.
- Do put studio variation in `src/tenants/*` or `src/config/studios/*`.
- Don't call Supabase/DB from components; don't move business rules to the client.
- Don't rename tenant slugs (`coaching-studio`, …) casually.
- Don't invent features outside the epics; say so in notes if out of scope.

## Handy references

Seeds: [SEED_CONTEXT.md](SEED_CONTEXT.md). Handoff snapshot: [HANDOFF_DOCUMENT_COMPLETE_CONTEXT.md](HANDOFF_DOCUMENT_COMPLETE_CONTEXT.md). Deploy: `docs/05-deployment/`. Tests: `docs/06-quality-testing/`.
