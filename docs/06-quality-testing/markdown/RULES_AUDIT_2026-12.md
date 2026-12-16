# StudioVerse — RLS, Storage & API Security Audit (December 2026)

Replaces the Firestore rules audit of 2026-05-10 (archived in `docs/_archive/pre-supabase-2026-12/`).
Scope: Supabase Postgres RLS, storage policies, grants, and Next.js API routes. Source of truth is code:
`supabase/migrations/20260101000001..08*.sql`, `src/app/api/**`, `src/proxy.ts`, `src/lib/rate-limit.ts`.
Remediation is tracked as US-T6-08..13 in `docs/04-technical-stories/markdown/T6.md`.

## 1. Method

- Read every policy in `…02_rls.sql`, `…03_storage.sql`, `…04_grants.sql`, `…06_wallet_tx_support.sql`.
- Enumerated all `src/app/api/**/route.ts` handlers and noted whether they call `requireAuthUser`.
- No policy was changed by this audit; findings are documentation only.

## 2. Model summary

- Roles come from `users.user_type` (`superadmin`, `company`, `professional`, `individual`) via `app.*` helpers
  (`is_superadmin`, `is_company`, `is_professional`, `tenant_id`, `company_id`, `can_read_assignment_artifact`, `can_access_plan_subject`).
- Guard triggers: `guard_user_columns` (blocks edits to `id`, `user_type`, `tenant_id`, `email`, `legacy_firebase_uid`), `guard_plan_immutables`, `guard_coin_request_update`.
- `apply_writes` is `security invoker`, so RLS applies to shim writes. `claim_invitation` is service-role only.
- Privileged business logic runs in `/api/fn/[name]` (service role after `requireAuthUser`).
- **Tenant isolation is not enforced in RLS**; it is enforced in app code (`src/proxy.ts`, `/api/auth/session` wrong-studio guard).

## 3. Findings

| ID | Severity | Finding | Evidence | Fix |
|----|----------|---------|----------|-----|
| F-1 | Critical | Wallets and wallet transactions are client-writable by any authenticated user | `…06`: `wallets_insert`, `wallets_update`, `wallet_tx_insert` with `check true`; contradicts tightening intent of `…02` | Remove permissive policies; route all balance changes via server functions/RPC; keep superadmin-only update |
| F-2 | Critical | `/api/mail/send` is unauthenticated with caller-chosen from/to/body (open relay on Resend) | `src/app/api/mail/send/route.ts` | Require auth or signed server-only use; fix sender to tenant domain; rate limit |
| F-3 | High | Test endpoints exposed without auth, one echoes first 8 chars of the Resend key | `/api/test/{resend,groq,telegram,razorpay/*}`, `/test/*` pages | Delete or gate by `APP_ENV !== production` and superadmin |
| F-4 | High | AI endpoints unauthenticated (cost abuse) | `/api/assessments/{analyze-attempt,generate-questions}` | `requireAuthUser`, per-user rate limit |
| F-5 | High | Any authenticated user can read all `users` rows (PII across tenants) | `users_select using (true)` | Scope to own row, same tenant/company, superadmin; expose public fields via a view |
| F-6 | High | Any signed-in user can write `assessments`, `programs`, `events` and storage buckets `programs`, `events` | policies in `…02`, `…03` | Restrict to owner/superadmin; creators go through `createProgram` etc. functions |
| F-7 | Medium | Open `using (true)` policies on collaboration tables (see §4) | `invitations`, `assignments`, `cohorts`, `cohort_members`, `cohort_assignments`, `referrals`, `program_promotion_requests`, `bot_hero_requests`, `lead_unlocks` | Tenant + owner scoping per table |
| F-8 | Medium | Razorpay `verify`/`fail`/`create-order` not bound to a user | `src/app/api/payments/razorpay/*` | Require auth; bind order to `user_id`; idempotent credit |
| F-9 | Medium | Rate limiting is in-memory per instance and applied only to `/api/bot/*` | `src/lib/rate-limit.ts` | Shared store (Upstash/Postgres) on mail, AI, payments |
| F-10 | Medium | Insert-only open policies let anyone forge records | `coin_orders`, `cashout_requests`, `notification_logs`, `assessment_attempts`, `assessment_reports` insert `check true` | Require `user_id = auth.uid()` |
| F-11 | Low | Mail domain split: app mail uses `coachingstudio.in`, auth mail uses `thestudioverse.in` | `mail.service.ts`, `/api/mail/send`, `ContactForm`, legal pages | Unify (US-T6-12) |
| F-12 | Low | `public-profile/[profileId]` projection should expose only public fields | route handler | Verify projection; add test |
| F-13 | Info | Anon read on `tenants`, `assessments`, `programs`, `events`, `coin_packages`, `bot_knowledge` | `…02` | Intended for landing; confirm no secrets in `tenants.data`/config columns |

## 4. Per-table policy matrix (current)

| Area | Select | Insert | Update | Delete |
|------|--------|--------|--------|--------|
| `users` | any authenticated (F-5) | own (via register/claim) | own, guarded columns | superadmin |
| `tenants` | anon | superadmin | superadmin | superadmin |
| `assessments`, `programs`, `events` | anon | any authenticated (F-6) | any authenticated (F-6) | owner/superadmin |
| `assessment_questions` | any authenticated | superadmin | superadmin | superadmin |
| `coin_packages`, `bot_knowledge` | anon | superadmin | superadmin | superadmin |
| reference tables (earning/promotion/listing/bot-hero packages, categories, languages, competency) | authenticated | superadmin | superadmin | superadmin |
| `wallets`, `wallet_transactions` | owner/company/superadmin | any authenticated (F-1) | any / superadmin (tx) | none |
| `invitations`, `assignments`, `cohort*`, `referrals`, `lead_unlocks` | any authenticated | any authenticated | mostly any authenticated | restricted |
| `program_promotion_requests`, `bot_hero_requests` | any authenticated | any authenticated | any authenticated | none |
| `coin_orders`, `cashout_requests` | owner/superadmin | any authenticated (F-10) | superadmin (cashout) | none |
| `messages` | sender or receiver | sender | receiver only | none |
| `audit_logs`, `guest_logs`, `notification_logs` | superadmin | no client insert (notification_logs: any) | none | none |
| `notification_dispatch_markers` | none | none | none | none (service role) |

## 5. Storage

| Bucket | Visibility | Write |
|--------|-----------|-------|
| `assessments`, `coin-packages` | public | superadmin |
| `programs`, `events` | public | any authenticated (F-6) |
| `profiles` | private | owner folder `(storage.foldername(name))[2] = uid` |
| `tenants`, `bot-hero-packages`, `promotion-packages`, `listing-packages` | private | superadmin |

## 6. API route auth inventory

| Route | Auth | Note |
|-------|------|------|
| `/api/auth/session`, `/api/auth/register` | session | register rejects superadmin; email from session |
| `/api/fn/[name]`, `/api/users/create-scoped`, `/api/admin/users/create-superadmin`, `/api/admin/tenants/ensure-treasury` | `requireAuthUser` | role checks inside handlers |
| `/api/cron/notifications` | `Bearer CRON_SECRET` | verify 401 without it |
| `/api/bot/*` | rate limited | per-instance only |
| `/api/mail/send` | none | F-2 |
| `/api/test/*` | none | F-3 |
| `/api/assessments/{analyze-attempt,generate-questions}` | none | F-4 |
| `/api/payments/razorpay/*` | none | F-8 |

## 7. Remediation plan

1. Immediate (before cutover): F-1, F-2, F-3, F-4 (US-T6-08, 09).
2. Phase 7 hardening: F-5, F-6, F-10 (US-T6-10, 11); F-8, F-9; unify mail domain F-11 (US-T6-12).
3. Add RLS test pack (QUALITY_PLAN §5) proving each fixed policy denies cross-user/tenant access (US-T6-13).

## 8. Re-audit checklist

- [ ] No `check (true)`/`using (true)` on write paths outside intentional public inserts.
- [ ] Every API route either authenticates or is documented public.
- [ ] No secret material in any response body.
- [ ] Storage write policies match §5.
