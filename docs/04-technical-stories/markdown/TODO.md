# StudioVerse — Outstanding Work & Test Strategy

**Last updated:** December 2026 · **Status:** Supabase migration Phases 0–6 done; Phase 7 (testing/hardening) next; Phase 8 (cutover) after.
Epic detail: [T6](T6.md) (migration), [T4](T4.md) (security). Audit: `docs/06-quality-testing/markdown/RULES_AUDIT_2026-12.md`. Plan: `docs/06-quality-testing/markdown/QUALITY_PLAN.md`.

---

## P0 — Before cutover / public launch (Phase 7)

| # | Item | Pointer |
|---|---|---|
| 1 | **Harden wallets**: remove client insert/update policies on `wallets` and `wallet_transactions`; move all balance mutation to SECURITY DEFINER RPCs or `/api/fn` handlers | `supabase/migrations/…06_wallet_tx_support.sql`; services `wallet.service.ts`, `coinOrders.service.ts` |
| 2 | **Authenticate open API routes**: `/api/mail/send` (open relay), `/api/assessments/{generate-questions,analyze-attempt}` (AI cost), `/api/payments/razorpay/{create-order,verify,fail}` (bind to caller + order) | `src/app/api/**` |
| 3 | **Remove/gate diagnostics** `/api/test/*` and `/test/*` in production (the Resend test route echoes a key prefix) | `src/app/api/test`, `src/app/test` |
| 4 | **Replace stale Firebase-era tests**: `tests/rules/*`, `tests/helpers/{admin-firestore,emulator,auth,playwright-auth}.ts`, `e2e/**` (phone-OTP + `FIREBASE_ADMIN_*`) → Supabase RLS tests + email-OTP/password e2e helpers | `vitest.config.ts`, `playwright.config.ts` |
| 5 | **Unify mail domain** on `thestudioverse.in` (or per-tenant verified domains): `mail.service.ts`, `/api/mail/send`, `/api/test/resend`, `ContactForm`, coaching tenant config, legal pages | |
| 6 | **Fix `manage-users` empty-email lookup** (create-scoped requires email) | `src/services/manage-users.service.ts` |
| 7 | **Tenant isolation in RLS** for programs/events/assessments/assignments/cohorts/referrals/messages/requests | `…02_rls.sql` |
| 8 | Restrict any-signed-in write on `programs`, `events`, `assessments` (use `/api/fn` create/update handlers only) and storage buckets `programs`/`events` | |
| 9 | Confirm Supabase **Email OTP Length** (6 vs default 8) and custom-SMTP rate limits | Dashboard → Auth |
| 10 | Rotate the exposed Resend key; set `RESEND_API_KEY` + `CRON_SECRET` on Vercel | Runbook §5, §11 |
| 11 | **Reconcile legacy records** before production: review and backfill legacy pending cohort-invitation links; identify and reconcile historical treasury utilization flagged by refund reversals | `supabase/migrations/20260101000010_cohort_membership_save.sql`, `supabase/migrations/20260101000014_treasury_membership_refunds.sql` |
| 12 | **Implement cashout payouts** before enabling production cashouts: replace the queued payout placeholder with a real provider integration, including idempotency, status handling and reconciliation | `src/server/functions/wallets/mutations.ts` |

## P1 — Cutover & cleanup (Phase 8)

- Rehearse ETL on a clone; write-freeze; final `migrate-firestore.mts --apply` (never `--skip-storage` with `--apply`); smoke; switch traffic. See `SUPABASE_PROD_ROLLOUT_RUNBOOK.md`.
- Remove Firebase: deps `firebase`, `firebase-admin`, `@firebase/rules-unit-testing`; `src/services/firebase.ts` facade; `firebase.json`, `firestore.rules(.bak)`, `firestore.indexes.json`, `storage.rules`, `functions/`, `firestore-debug.log`; scripts `reset-firestore-test.mjs`, `db:reset:*`, `emulator`; `firebasestorage.googleapis.com` in `next.config.ts`; `FIREBASE_*`/`PRD_*` env.
- Update root `README.md`/`CLAUDE.md`/`AGENTS.md` once Firebase is gone.

## P2 — Quality & platform

- GitHub Actions CI: `tsc --noEmit`, `lint`, `build`, `vitest`, RLS tests, Playwright smoke.
- Shared rate limiting (Upstash/Vercel KV or Postgres) replacing in-memory `src/lib/rate-limit.ts`; apply to auth-adjacent, mail, AI, payment routes.
- Error boundaries (`error.tsx`, `not-found.tsx`) per tenant tree.
- Production error tracking (Sentry/Vercel logs) and alerts.
- Prettier + commitlint.
- Document and validate a local Supabase stack (`supabase start`) for offline dev.
- `src/store` is empty; either adopt Zustand where state is shared or delete the folder/readme.

## P3 — Product backlog (carried forward, still valid)

- Dashboard: Coin Requests tile in ACTIONS section.
- `assign-activity` menu item (`src/modules/activities/config/menuConfig.ts`) points to `/dashboard` — create page or remove.
- Admin UI for wallet adjustments/reversals (types `adjustment_credit`, `adjustment_debit`, `reversal`, `expiry` exist).
- Orders export / reporting (CSV) for finance reconciliation.
- `ImageBasedSingleChoice` quiz runner (type defined, runner not implemented).
- Add `source` to `ReferralRecord` for bot-vs-manual reporting; `/api/bot/referral` has no auth (rate-limited only).
- SEO `generateMetadata` per landing page; analytics instrumentation.
- Benefits section (Coach vs Learner cards) on landing.
- In-app notification centre; notification delivery audit.
- Creator earnings wallet UI; advanced monetisation reporting; lead monetisation settings.
- Assessment versioning (snapshot questions at attempt time).
- Superadmin reports (priority order): Tenant Health Scorecard; Coin Economy Summary; Referral Funnel; Assignment Activity; User Growth; Cashout Pipeline; Coin Purchase Report; Assessment Completion; Wallet Reconciliation (treasury vs sum of wallets — also a migration health check); Bot Engagement; Inactive Tenant; Content Library; Cohort Utilisation; Active Users 30d; Promotion Request Report.
- Performance: load test (1000+ concurrent), index review, CDN/caching.

---

## Findings & gaps register (work one by one)

Status: `[ ]` open · `[~]` in progress · `[x]` done. Audit IDs refer to `RULES_AUDIT_2026-12.md`.

### Security (from the RLS/API audit)

- [ ] **G-01 (F-1, Critical)** Wallets/wallet_transactions writable by any signed-in user — remove permissive policies; mutate via RPC/server functions.
- [ ] **G-02 (F-2, Critical)** `/api/mail/send` is an open relay — require auth, fix sender domain, rate limit.
- [ ] **G-03 (F-3, High)** `/api/test/*` and `/test/*` exposed; Resend test route echoes first 8 chars of the key — delete or gate.
- [ ] **G-04 (F-4, High)** AI routes `/api/assessments/{analyze-attempt,generate-questions}` unauthenticated — require auth + per-user rate limit.
- [ ] **G-05 (F-5, High)** Any signed-in user can read all `users` rows (cross-tenant PII) — scope select, expose public fields via view.
- [ ] **G-06 (F-6, High)** Any signed-in user can write `assessments`, `programs`, `events` and their storage buckets — restrict to owner/superadmin.
- [ ] **G-07 (F-7, Medium)** `using (true)` policies on collaboration tables (invitations, assignments, cohorts, cohort_members, cohort_assignments, referrals, promotion/bot-hero requests, lead_unlocks).
- [ ] **G-08 (F-8, Medium)** Razorpay create-order/verify/fail not bound to a user; no webhook; crediting is client-driven — bind to `user_id`, idempotent server-side credit, add webhook.
- [ ] **G-09 (F-9, Medium)** Rate limiting is in-memory per instance and only on `/api/bot/*` — move to shared store, extend to mail/AI/payments.
- [ ] **G-10 (F-10, Medium)** Insert policies `check true` on coin_orders, cashout_requests, notification_logs, assessment_attempts, assessment_reports — require `user_id = auth.uid()`.
- [ ] **G-11 (F-11, Low)** Mail domain split (`coachingstudio.in` app mail vs `thestudioverse.in` auth mail) — unify.
- [ ] **G-12 (F-12, Low)** Verify `public-profile/[profileId]` exposes only public fields; add a test.
- [ ] **G-13 (F-13, Info)** Confirm no secrets in anon-readable `tenants.data`/config columns.
- [ ] **G-14** Tenant isolation not enforced in RLS (only in app code/proxy) — add tenant-scoped policies.
- [ ] **G-15** Rotate the exposed Resend API key; set `RESEND_API_KEY` and `CRON_SECRET` on Vercel.
- [ ] **G-16** Several money-moving flows run from client-side service code (assign activity, promotion charge, purchased-coin credit, development plan finalise) — move to server functions (see E7, E13, E18, E22, E23).
- [ ] **G-17** `create-scoped` uses a legacy wallet id format — align with current wallet ids.

### Platform & configuration

- [ ] **G-18** Set Supabase Email OTP Length (6 vs 8); client currently accepts 6–8 digits. Check custom-SMTP rate limits.
- [ ] **G-19** `SUPABASE_ACCESS_TOKEN` in `.env.local` is a placeholder; Supabase CLI not configured (no `supabase/config.toml`).
- [ ] **G-20** Decide: promote existing Supabase project to production or create a new one.
- [ ] **G-21** Proxy route guard covers only a subset of routes — review and extend.
- [ ] **G-22** `--tenant-*` CSS branding variables are unused — wire up or remove.
- [ ] **G-23** Per-tenant `notificationSettings` may live in `tenants.data` — confirm and document/type it.
- [ ] **G-24** Tenant form edge case: choosing a competency framework before typing the tenant id can look blank (saved value is re-keyed correctly) — improve UX.
- [ ] **G-25** `manage-users` empty-email lookup bug (create-scoped requires email).

### Testing & tooling

- [ ] **G-26** Replace Firebase-era tests (`tests/rules/*`, `tests/helpers/*`, `e2e/**`) with Supabase RLS tests and email-OTP/password e2e helpers.
- [ ] **G-27** No CI — add GitHub Actions (tsc, lint, build, vitest, RLS, Playwright smoke).
- [ ] **G-28** Test-data CSV sheets in `docs/06-quality-testing/testdata/` lack the new journeys (AUTH-04..08, SA-13); regenerate.
- [ ] **G-29** `TEST_CASES.md` total (261) differs from ~264 IDs — reconcile.

### Cutover & cleanup (Phase 8)

- [ ] **G-30** Rehearse ETL on a clone; write-freeze; final `migrate-firestore.mts --apply` (never `--skip-storage` with `--apply`).
- [ ] **G-31** Remove Firebase code, deps, config and env (see P1 list above).
- [ ] **G-32** Clean up `/tmp/mig/` helper scripts; commit the docs and code changes.

### Documentation

- [ ] **G-33** Original executive product document (pre-rewrite) was not archived — recoverable only from git history.
- [ ] **G-34** Review the architecture docs' unverified items: per-tenant Razorpay env-var prefix; auth modal flow details; `DATABASE_SPECIFICATION.md` note on tables without a `data` column.
- [ ] **G-35** Product gaps noted in epics: no native (Capacitor) wrapper (E1); no separate epics for messaging/leads, cohorts, bot, public profile, cron, Razorpay orders (covered inside E16/E9/E12/E6/E15/E13).

### Authentication email branding

- [ ] **G-36** Use studio-specific subjects for registration, sign-in and password-reset verification codes, such as "Your Training Studio verification code" and "Your Coaching Studio verification code". Keep the shared StudioVerse sender; Supabase Auth sends these emails independently of tenant mail configuration.
  - Evaluate native Supabase subject templates using an allowlisted per-request redirect URL versus a custom Send Email hook. The approach is not yet chosen; a hook replaces Supabase's built-in email sending for all auth email types.
  - Identify the requested studio reliably for new users and existing users with multiple studio memberships; provide a StudioVerse fallback for `/admin` and unknown contexts.
  - Verify both signup and sign-in templates, password reset and multi-studio flows without disrupting OTP delivery or changing existing redirect security.

---

## Journey testing — critical path (run first)

1. Landing loads without errors (all three studios).
2. Register all 3 self-register roles by **email OTP**; wallets created; registration bonus once.
3. Login each role by **password** and by **OTP**; correct dashboard/menu.
4. Profile: incomplete blocks assignment; completion unblocks and rewards once.
5. Wallet: debit on assignment; ledger entry; treasury return trigger.
6. Professional assigns Program to Individual → appears in My Activities.
7. Cohort create + bulk assign.
8. Referral create → join → wallet credit.
9. RBAC: menus per role; URL bypass blocked by `src/proxy.ts`.
10. Superadmin creates Assessment → Individual completes → report.
11. Superadmin portal: tenant create/edit, competency seeding, approvals, seed data.

Automatable vs manual breakdown and the full catalogue: [TEST_CASES.md](TEST_CASES.md) and `QUALITY_PLAN.md`. Manual-only: responsive visuals, email deliverability, real payments, AI content quality, accessibility, load.

## Summary

| Category | Count |
|---|---|
| P0 items (pre-launch) | 12 |
| P1 cutover/cleanup items | 3 groups |
| P2 quality/platform | 7 |
| P3 backlog | ~15 |
