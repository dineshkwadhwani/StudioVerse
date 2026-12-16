# StudioVerse Technical Architecture — Part 2: Backend

Companion: `DATABASE_SPECIFICATION.md` (full schema), `API_AND_SERVER_FUNCTIONS_REFERENCE.md`, `AUTH_AND_ACCESS.md`.

## 1. Backend stack

Supabase Postgres (document-style tables), Supabase Auth, Supabase Storage, Row Level Security, SQL RPCs, plus Next.js route handlers and `src/server/functions` for trusted logic. Migrations are in `supabase/migrations/*.sql` (eight files: schema, RLS, storage, triggers/helpers, `claim_invitation`, parity fixes, `apply_writes`, etc.).

## 2. Schema conventions

- Each collection is a table (camelCase collection → snake_case table). Typical columns: `id text pk`, `tenant_id`, key relational columns, `created_at`, `updated_at`, and `data jsonb` holding all other fields. `schema.generated.ts` (from `scripts/gen-db-schema.mjs`) lists known columns per table; the shim writes those to columns and everything else into `data`, aliasing camelCase ↔ snake_case.
- Tables without `data`: assessment_attempts, assessment_questions, assessment_reports, audit_logs, categories, competency, earning_packages, guest_logs, languages, notification_logs, wallets.
- Users: `public.users.id = auth.users.id`, `user_type` ∈ superadmin/company/professional/individual, `tenant_id` (`platform` for superadmins), `email` unique.
- See `DATABASE_SPECIFICATION.md` for every table, key, and alias.

## 3. Row Level Security

Enabled on all tables. Helper functions in schema `app` (`is_superadmin()`, `is_company()`, `is_professional()`, tenant/user lookups) back the policies. Pattern: users read/write their own rows; companies/professionals access rows in their tenant/association; superadmins access all; public-read tables (tenants, programs, events, tools, packages, languages…) allow anonymous reads. The trigger `guard_user_columns` prevents clients changing privileged user columns (role, tenant, email). Note that migration 6 added `wallets_insert`/`wallets_update` policies for parity with the old Firestore rules, so wallet integrity depends on server functions plus these policies, not on RLS alone. Service role bypasses RLS.

## 4. Triggers and RPCs

- `updated_at` triggers and auth/profile guards (see spec).
- `apply_writes(ops jsonb)`: atomic multi-document set/update/delete with optimistic version guards, used by `runTransaction`/`writeBatch` in the shim (client retries up to 6 times on conflict).
- `claim_invitation(user_id, email, tenant_id)`: service-role only; turns a pending invitation into a `users` row, marks it claimed and links assignments.

## 5. Storage

Buckets (public/private mix) with policies keyed on path prefix (tenant/user id); `profiles/{tenant}/{uid}/…` is the active upload path. Public URL when readable, otherwise 10-year signed URL. Full list in `DATABASE_SPECIFICATION.md`.

## 6. Server functions

Registered in `src/server/functions/index.ts` and invoked through `/api/fn/[name]`. Groups: wallet (registration bonus, profile reward, treasury backfill, referral payout), messaging (lead/message unlock, intro message), content (create/update program, event, assessment with zod schemas and audit logs), seeds (languages, taxonomy, competencies, six package types). Errors use `FnError` codes mapped to HTTP statuses. Each function re-derives the caller from the access token and checks role, status and tenant. Details: API reference.

## 7. API routes

Authentication (`auth/session`, `auth/register`), admin (`create-superadmin`, `ensure-treasury`), managed users (`users/create-scoped`), payments (Razorpay create/verify/fail), AI (assessment generation/analysis, bot chat/retrieve), bot logging/referral, public profile, mail, cron notifications, and `test/*` diagnostics. See the reference for auth and rate limits.

## 8. Wallet and economy

Wallets: per-user `{tenant}::{user}` and tenant treasury `treasury::{tenant}` (opening balance default 100000, `wallet_config.superAdminOpeningCoins`). Transactions in `wallet_transactions` with sources: registration, profile-completion, referral, assignment, promotion, manual_offline_allocation, cashout, lead-unlock, message-unlock. Rewards are debited from the treasury (auto top-up). Purchases use Razorpay with per-tenant keys (`src/lib/payments/razorpay.ts`).

## 9. Notifications and email

`src/server/notifications/runScheduledNotifications.ts` implements reminders; templates per tenant (`notification-templates.json`, `mailTemplates`, resolved by `lib/notifications/templateResolver`); sends via Resend; audit in `notification_logs`; dedupe in `notification_dispatch_markers`.

## 10. Security model and known gaps

- Defence in depth: proxy → RLS → server-function checks → tenant isolation. Service-role key server-only.
- Unauthenticated routes: mail, payments, AI, test routes (see API reference §4); in-memory rate limiting only.
- `users/create-scoped` creates wallets with legacy id `userId`, differing from `{tenant}::{user}`.
- Legacy Firebase artefacts (`firestore.rules`, `storage.rules`, `tests/rules`, emulator scripts) are not enforced at runtime.
- Auth email delivery/OTP policy is configured in the Supabase dashboard.
