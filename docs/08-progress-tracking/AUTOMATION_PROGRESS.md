# StudioVerse — Project Progress Tracker

Last updated: December 2026. Code is the source of truth; see `docs/04-technical-stories/markdown/Technical_stories_Master.md` for story-level status.

## 1. Headline

- Platform has been migrated from Firebase to Supabase (Postgres + RLS + Auth + Storage); Vercel hosts Next.js 16.
- Migration phases 0–6 are done; Phase 7 (testing/RLS hardening) is next; Phase 8 (production cutover + Firebase removal) follows.
- Biggest risks: client-writable wallets (F-1) and unauthenticated mail/AI/test/payment routes (F-2..F-4). See `docs/06-quality-testing/markdown/RULES_AUDIT_2026-12.md`.
- Test automation is stale: rules and e2e suites still target the Firebase emulator and phone OTP.

## 2. Migration phases (T6)

| Phase | Scope | Status |
|-------|-------|--------|
| 0 | Discovery, target design | ✅ Done |
| 1 | Project setup, env, client/server Supabase helpers | ✅ Done |
| 2 | Schema (37 tables), RLS, storage, grants (`supabase/migrations/…01–05`) | ✅ Done |
| 3 | Auth: email OTP + password, session bootstrap, `claim_invitation` | ✅ Done (3b fixes applied) |
| 4 | Data-access shim (`src/services/firebase.ts` facade → Supabase, `apply_writes`) | ✅ Done |
| 5 | Server functions (`/api/fn/[name]`), cron notifications, treasury trigger (`…07`) | ✅ Done |
| 6 | ETL `scripts/migrate-firestore.mts` (users 13, wallets 14, tx 29, 67 storage objects) | ✅ Done (6b fixes: tenant `data` column `…08`) |
| 7 | Testing, RLS hardening (wallets, open policies), mail domain unification | ⏳ Next |
| 8 | Prod cutover with write freeze, Firebase removal, Resend key rotation | ⏳ Planned |

Runbook: `docs/05-deployment/SUPABASE_PROD_ROLLOUT_RUNBOOK.md`.

## 3. Epic status (technical)

| Epic | Area | Status |
|------|------|--------|
| T0 | Repo, tooling | ✅ Done; Prettier and commitlint gaps |
| T1 | Backend (Supabase) | ✅ Done; wallet policy hardening pending |
| T2 | Frontend architecture | 🟡 Mostly done; no `error.tsx`, no client stores |
| T3 | Deployment | 🟡 Vercel + daily cron; no CI |
| T4 | Security | 🟡 Known gaps F-1..F-13 |
| T5 | White-label / studio config | ✅ Done; only `coaching-studio` tenant row exists in DB |
| T6 | Firebase → Supabase migration | 🟡 7 of 20 stories done |

Totals: T0–T5 = 58 stories (40 done, 16 partial, 2 gap); T6 = 20 stories (7 done, 13 planned).

## 4. Functional status

Functional epics are implemented in code on Supabase, including role-aware dashboards, wallets/treasury, programs/events/assessments, search and messaging, development plans. Verification of each against the migrated backend is part of Phase 7.

## 5. Test automation status

| Layer | State |
|-------|-------|
| Unit (`tests/unit`) | Sanity test only |
| Rules (`tests/rules`) | Stale (Firebase emulator) — rewrite as RLS tests |
| E2E (`e2e/**`, 30 tests from 2026-05-11) | Stale (Firebase + phone OTP `000000`); not runnable against Supabase |
| Manual packs | Current — `docs/06-quality-testing/markdown/` |
| CI | None |

Plan: `docs/06-quality-testing/markdown/QUALITY_PLAN.md`. Scripts: `npm run test`, `test:unit`, `test:rules`, `sanity*` (Firebase-era `emulator`, `db:reset:test*` to be removed in Phase 8).

### Automation rollout

| Step | Status |
|------|--------|
| A. Rewrite auth helper (Supabase password/OTP) | ⏳ Not started |
| B. Port sanity suite (SuperAdmin 17, Company 8, Coach 12, Individual 8, cross-role 1 specs) | ⏳ Not started |
| C. RLS test pack | ⏳ Not started |
| D. API/function tests | ⏳ Not started |
| E. CI hookup | ⏳ Not started |

## 6. Open P0 items

1. Remove permissive wallet client-write policies (F-1).
2. Authenticate or remove `/api/mail/send`, `/api/test/*`, AI and payment routes (F-2, F-3, F-4, F-8).
3. Decide production Supabase project (promote existing vs new) — runbook §1.
4. Set Supabase Email OTP length consistently and configure Resend SMTP on `thestudioverse.in`.
5. Unify mail domain (`coachingstudio.in` vs `thestudioverse.in`).
6. Restore a working e2e auth helper.

## 7. Decision log

| Date | Decision |
|------|----------|
| 2026-05 | Firebase sanity suite (30 tests) completed; later retired by migration |
| 2026-12 | Migrate to Supabase; email is identity, phone is profile-only |
| 2026-12 | Auth by email OTP + password; superadmin only at `/admin` |
| 2026-12 | ETL merged duplicate Mukesh Agarwal; wallet totals verified 100130/100000/130 |
| 2026-12 | Old docs snapshotted to `docs/_archive/pre-supabase-2026-12/` |

## 8. Firebase leftovers to remove in Phase 8

`firebase.json`, `firestore.rules(.bak)`, `firestore.indexes.json`, `storage.rules`, `functions/`, `firestore-debug.log`, `firebase`/`firebase-admin` dependencies, env vars `FIREBASE_*`/`NEXT_PUBLIC_FIREBASE_*`/`PRD_*`.
