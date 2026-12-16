# StudioVerse — Quality Plan (Supabase era)

Replaces the archived HTML quality plan. Companion docs: `RULES_AUDIT_2026-12.md`, `SUPERADMIN_AND_LANDING_TEST_JOURNEYS.md`, `ROLE_TEST_PACK_INDEX.md`, `docs/04-technical-stories/markdown/TEST_CASES.md`, `docs/05-deployment/SUPABASE_PROD_ROLLOUT_RUNBOOK.md`.

## 1. Goals

1. Prove the Firebase → Supabase migration lost no data and no behaviour (T6 Phase 7 exit).
2. Prove tenant, role and wallet isolation under RLS.
3. Keep a fast smoke suite green before every deploy.
4. Keep login (password and email OTP) reliable for all roles.

## 2. Test layers

| Layer | Tooling | Status |
|-------|---------|--------|
| Unit | Vitest (`tests/unit`, `npm run test:unit`) | Only `sanity.test.ts`; needs real unit tests for services/helpers |
| RLS / DB | Vitest against local or test Supabase (`tests/rules`) | **Stale** — written for the Firebase emulator; rewrite (US-T6-13) |
| API / server functions | Vitest + fetch against `/api/*`, `/api/fn/*` | Not started |
| E2E | Playwright (`e2e/**`, `npm run sanity`) | **Stale** — 30 tests use Firebase emulator and phone OTP `000000`; rewrite auth helper first |
| Manual | Role packs + journeys docs | Current |
| Migration | Reconciliation script/queries | Defined in §7 |

## 3. Environments and data

- Single Supabase project today (see runbook §1); a separate test project or local `supabase start` is required before destructive RLS tests.
- Test users: create via `/api/admin/users/create-superadmin` and `/api/users/create-scoped`, never share production accounts.
- Email OTP: use a Supabase test inbox or the Auth admin API to read codes; do not weaken production auth for tests.
- Seed data: use SuperAdmin Seed Data tools (competencies, packages, languages, taxonomy). Static files live in `testdata/` (untouched).
- Never place secrets in test files; use env var names (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`).

## 4. Login test cases (must pass for every role)

OTP length is a Supabase Auth setting (default 8; some projects use 6). The UI accepts 6–8 digits; tests must read the configured length.

| ID | Case | Expected |
|----|------|----------|
| LGN-01 | Password login, valid | Lands on `/<tenant>/dashboard` |
| LGN-02 | Password login, wrong password | Friendly error, no email enumeration |
| LGN-03 | Password below 8 chars on set/reset | Rejected |
| LGN-04 | Email OTP request + valid code | Signed in; set-password step shown if `password_set` missing |
| LGN-05 | OTP wrong / expired code | Friendly error, can retry/resend |
| LGN-06 | OTP with fewer than 6 digits | Submit disabled |
| LGN-07 | OTP request spam | Rate-limit message; modal stays usable |
| LGN-08 | Forgot password (code flow) then new password | Old password invalid, new works |
| LGN-09 | Unregistered email | Routed to registration, not an error page |
| LGN-10 | Same email at another studio | `wrong-studio` guidance |
| LGN-11 | Superadmin in studio modal | Signed out + `/admin` link |
| LGN-12 | Superadmin at `/admin` (password and OTP) | Portal opens |
| LGN-13 | Non-superadmin at `/admin` | Denied |
| LGN-14 | Invited email first OTP login | `claim_invitation` creates profile, invitation `claimed` |
| LGN-15 | Unauthenticated hit on protected route | Redirect `/<tenant>/auth`; wrong role → `/<tenant>/dashboard` |
| LGN-16 | Sign out | Session cleared, protected routes redirect |

Journey mapping: LGN-01/02 → `AUTH-05`; LGN-04..07 → `AUTH-04`; LGN-03/08 → `AUTH-06`; LGN-11..13 → `AUTH-07`; LGN-10/14 → `AUTH-08`. Detailed cases `AUTH-001..023` are in `TEST_CASES.md`.

## 5. RLS test pack (Phase 7)

For each case use two users of different tenants/roles and assert via the anon-key client:

- Wallet and transaction writes by a normal user are **denied** (F-1) — fails today until fixed.
- `users` select cannot see other tenants' users (F-5).
- Non-owner cannot update/delete another's program/event/assessment (F-6).
- `guard_user_columns` rejects changes to `user_type`, `tenant_id`, `email`.
- `messages` readable only by sender/receiver; update only by receiver.
- `audit_logs`, `guest_logs` readable only by superadmin.
- Storage: `profiles` owner-folder only; admin buckets superadmin-only.
- Unauthenticated calls to `/api/mail/send`, `/api/assessments/*`, `/api/test/*`, `/api/payments/*` return 401 once fixed (F-2..F-4, F-8).
- `/api/cron/notifications` returns 401 without `Bearer CRON_SECRET`.

## 6. Smoke pack (pre-deploy, ~20 min)

`AUTH-05`, `AUTH-04`, `SA-01`, `SA-03`, `SA-07`, `SA-11`, `LAND-02`, `AUTH-02`, `PRO-02`, `CRE-05` plus `npx tsc --noEmit` and `npm run build`.

## 7. Migration reconciliation (Phase 7 / cutover)

Compare Firebase source vs Supabase after ETL (`scripts/migrate-firestore.mts`):

| Check | Expected (last dry run) |
|-------|-------------------------|
| users | 13 (duplicate merged) |
| wallets / transactions | 14 / 29 |
| wallet totals | 100130 / 100000 / 130 |
| storage objects | 67, zero Firebase URLs in rows |
| Every user can sign in by OTP and by password | pass |
| Each studio dashboard renders for each role | pass |

## 8. Exit criteria for T6 Phase 7

- [ ] F-1..F-4 fixed and covered by tests.
- [ ] RLS pack (§5) automated and green.
- [ ] Login cases LGN-01..16 pass (manual or automated).
- [ ] E2E auth helper rewritten for Supabase and sanity suite green.
- [ ] Mail domain unified (US-T6-12).
- [ ] Reconciliation (§7) signed off.

## 9. Defect handling

Log defect IDs in the `ROLE_SHEET_*.csv` result columns; link findings to `TODO.md` priorities. Critical = data loss, cross-tenant leak, money movement bug; blocks release.

## 10. CI

None exists. Minimum: GitHub Actions running `tsc --noEmit`, lint, unit tests and `npm run build` (US-T3 gap).
