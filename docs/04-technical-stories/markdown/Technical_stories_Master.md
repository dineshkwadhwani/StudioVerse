# StudioVerse — Technical Stories Master (T-Index)

**Version 2.0 · December 2026 · Rewritten for the Supabase platform**
Old Firebase-era text (v1.0, March 2026) is preserved in `docs/_archive/pre-supabase-2026-12/`. Where the two disagree, **the code wins**.

## Platform in one paragraph

One Next.js 16 / React 19 / TypeScript repository serves three studios (Coaching, Training, Recruitment) through tenant-aware routing (`src/proxy.ts`, `src/lib/tenant`). Backend is Supabase: Postgres with row-level security, Auth (email OTP + password, SMTP via Resend on `thestudioverse.in`), Storage (9 buckets). Trusted logic runs in Next.js route handlers (`/api/*`, `/api/fn/[name]`) with the service role, plus Postgres RPCs and triggers. Deployment is Vercel (cron for notifications). Roles: `superadmin`, `company`, `professional`, `individual`.

## Epic index

| Epic | Title | Doc | Status |
|---|---|---|---|
| T0 | Project Setup & Dev Environment | [T0](T0.md) | ✅ Done (Prettier/commitlint not adopted) |
| T1 | Backend Setup (Supabase) | [T1](T1.md) | ✅ Done; 🟡 hardening |
| T2 | Frontend Architecture | [T2](T2.md) | ✅ Done; 🔴 error boundaries missing |
| T3 | Deployment & DevOps | [T3](T3.md) | 🟡 Partial (no CI) |
| T4 | Security & Access Control | [T4](T4.md) | 🟡 Partial (see audit) |
| T5 | Studio Config Architecture | [T5](T5.md) | ✅ Done |
| T6 | Firebase → Supabase Migration | [T6](T6.md) | 🔄 Phases 0–6 done; 7–8 pending |

Legend: ✅ done · 🟡 partial/changed · 🔴 gap · ⏳ planned.

## Story status board

### T0 (10 stories) — 8 ✅ · 2 🟡
01 repo ✅ · 02 branching ✅ · 03 local guide ✅ · 04 dependencies ✅ · 05 Next.js ✅ · 06 TypeScript ✅ · 07 ESLint+Prettier 🟡 (no Prettier) · 08 env vars ✅ · 09 README ✅ · 10 commit convention 🟡

### T1 (10) — 7 ✅ · 3 🟡
01 project ✅ · 02 database ✅ · 03 RLS baseline 🟡 hardening · 04 auth ✅ · 05 storage ✅ · 06 server functions ✅ · 07 migration tooling ✅ · 08 local emulation 🟡 (emulator retired) · 09 tables (37) ✅ · 10 logging 🟡

### T2 (11) — 8 ✅ · 2 🟡 · 1 🔴
01 folders ✅ · 02 app shell ✅ · 03 routing ✅ · 04 modules ✅ · 05 state 🟡 (no Zustand) · 06 service layer ✅ · 07 constants ✅ · 08 utilities ✅ · 09 error handling 🔴 · 10 forms 🟡 · 11 landing config ✅

### T3 (10) — 6 ✅ · 3 🟡 · 1 🔴
01 Vercel ✅ · 02 GitHub 🟡 · 03 env vars ✅ · 04 backend deploy config ✅ · 05 CI/CD 🔴 · 06 multi-env 🟡 · 07 domains 🟡 · 08 SSL ✅ · 09 build validation ✅ · 10 rollback ✅

### T4 (10) — 4 ✅ · 6 🟡
01 roles ✅ · 02 auth guards ✅ · 03 RLS 🟡 · 04 isolation 🟡 · 05 secure functions ✅ · 06 validation 🟡 · 07 audit log ✅ · 08 rate limiting 🟡 · 09 env secrets 🟡 · 10 PII 🟡

### T5 (7) — 7 ✅
Config schema · registry · branding · role labels · notification templates · per-studio Razorpay · DB-driven tenant settings

### T6 (20) — 7 ✅ · 13 ⏳ (Phase 7: 08–15, Phase 8: 16–20)

## Totals

| | Stories | ✅ | 🟡 | 🔴 | ⏳ |
|---|---:|---:|---:|---:|---:|
| T0–T5 | 58 | 40 | 16 | 2 | 0 |
| T6 | 20 | 7 | 0 | 0 | 13 |

## Cross-cutting architecture reference (code-verified)

| Concern | Where |
|---|---|
| Tenant routing | `src/proxy.ts`, `src/lib/tenant/routing.ts`, `src/tenants/index.ts` |
| Auth (client) | `src/services/auth.service.ts`, `src/lib/auth/client.ts`, `LoginRegisterModal.tsx`, `SuperAdminPortal.tsx` |
| Auth (server) | `src/lib/auth/server.ts` (`requireAuthUser`, `toSessionProfile`), `src/lib/supabase/*`, `src/server/auth-admin.ts` |
| Data access | `src/services/*.service.ts` → `src/lib/db/firestore.ts` (shim) → Supabase |
| Server functions | `src/app/api/fn/[name]/route.ts` → `src/server/functions/{wallets,messaging,content,admin}` |
| Server functions catalogue | wallets: `issueRegistrationBonus`, `issueProfileCompletionReward`, `backfillTenantTreasuryWallets`, `processReferralJoinWithTreasury` · messaging: `sendIntroMessage`, `unlockLead`, `unlockMessage` · content: `createProgram/updateProgram`, `createEvent/updateEvent`, `createAssessment/updateAssessment` · admin: `seedCompetencies`, `seedEarningPackages`, `seedCreditPackages`, `seedPromotionPackages`, `seedListingPackages`, `seedBotPackages`, `seedLeadPackages`, `seedLanguages` |
| Taxonomy workbook import | Superadmin-only `/api/admin/taxonomy`; upload applies to exactly one selected tenant, and reset is blocked when its resources reference taxonomy. |
| REST routes | `/api/auth/{session,register}`, `/api/users/create-scoped`, `/api/admin/{users/create-superadmin,tenants/ensure-treasury}`, `/api/payments/razorpay/{create-order,verify,fail}`, `/api/assessments/{analyze-attempt,generate-questions}`, `/api/bot/{chat,retrieve,guest-log,referral}`, `/api/mail/send`, `/api/public-profile/[profileId]`, `/api/cron/notifications`, `/api/test/*` (dev diagnostics — to be gated) |
| Schema / policies | `supabase/migrations/20260101000001…08_*.sql` |
| Migration ETL | `scripts/migrate-firestore.mts` |
| Treasury economics | `src/constants/wallet.ts`, `src/server/functions/wallets/treasury.ts`, trigger `app.return_debits_to_treasury` |

## Related documents

`docs/04-technical-stories/markdown/TODO.md` (backlog) · `TEST_CASES.md` (test catalogue) · `docs/05-deployment/SUPABASE_PROD_ROLLOUT_RUNBOOK.md` · `docs/06-quality-testing/markdown/QUALITY_PLAN.md` · `docs/06-quality-testing/markdown/RULES_AUDIT_2026-12.md` · `docs/08-progress-tracking/AUTOMATION_PROGRESS.md`.
