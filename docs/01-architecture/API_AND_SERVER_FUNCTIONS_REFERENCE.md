# API Routes and Server Functions Reference

Sources: `src/app/api/**/route.ts`, `src/server/functions/**`, `src/lib/db/functions.ts`, `src/lib/rate-limit.ts`, `vercel.json`.

## 1. Server-function protocol (`/api/fn/[name]`)

Client code calls `httpsCallable(functions, name)(data)` from `src/lib/db/functions.ts`, which issues `POST /api/fn/<name>` with body `{ "data": … }` and `Authorization: Bearer <supabase access token>`.

- Route: `src/app/api/fn/[name]/route.ts` (`maxDuration` 60). Caller = `requireAuthUser` (Bearer or cookie) + profile row from `users` via the service-role store → `FnCaller`.
- Success: `{ "data": <result> }`. Failure: `{ "error": { code, message, details? } }`; client throws `FunctionsError`.
- Unknown name → 404 `not-found`. Registry: `src/server/functions/index.ts`.

| `FnError` code | HTTP |
|---|---|
| unauthenticated | 401 |
| permission-denied | 403 |
| invalid-argument | 400 |
| not-found | 404 |
| failed-precondition | 412 |
| already-exists | 409 |
| resource-exhausted | 429 |
| internal | 500 |

Helpers: `requireCaller`, `requireSuperadmin` (active superadmin), `str`. Validation errors from content functions carry `details.fieldErrors` and `issues` (zod).

## 2. Server functions

| Function | Auth | Purpose |
|---|---|---|
| `issueRegistrationBonus` | self or active superadmin | One-time welcome coins (`walletConfig.registrationFreeCoins`, default 10) for company/professional/individual, debited from the tenant treasury (auto top-up). Idempotent (`already-credited`). |
| `issueProfileCompletionReward` | self or superadmin | 5 coins once when `profileCompletionPercent` ≥ 100 (source `profile-completion`). |
| `backfillTenantTreasuryWallets` | active superadmin | Create missing `treasury::<tenant>` wallets (optional `tenantId`) with the opening balance. |
| `processReferralJoinWithTreasury` | joiner, same-tenant company/professional, or superadmin | Match an open referral (`referred`/`reminded`) by phone then email, pay `referralFreeCoins` (default 5) to the referrer (or their company), mark `joined`. |
| `unlockLead` | same-tenant actor | Pay the configured lead fee (`lead_config`) to unlock contacting a user; credits treasury; writes `lead_unlocks`. Results: unlocked / already-unlocked / free. |
| `unlockMessage` | message receiver | Unlock a locked intro message for the individual lead fee. |
| `sendIntroMessage` | same-tenant sender | Send a templated intro message (`coach_company_t1/t2`, `individual_t1`); duplicates return `duplicate`; blocked for already-associated users (except individuals). |
| `createProgram`, `updateProgram` | active superadmin/company/professional | Validated program write; `tenantId`, `ownershipScope`, `ownerEntityId` immutable on update; audit log entry. |
| `createEvent`, `updateEvent` | same | Same for events. |
| `createAssessment`, `updateAssessment` | active superadmin | Validated assessment write (questions, scoring, report config). |
| `seedLanguages` | superadmin | 30 default languages for `{tenantId}`. |
| `seedCompetencies` | superadmin | From `config/competency-templates`; ids `{tenant}__{templateId}`. |
| `seedEarningPackages`, `seedCreditPackages`, `seedPromotionPackages`, `seedListingPackages`, `seedBotPackages`, `seedLeadPackages` | superadmin | Default package rows of each type for `{tenantId}`. |

Wallet ids: `{tenant}::{user}` (scoped) and `treasury::{tenant}`.

## 3. API routes

Auth legend: **Session** = valid Supabase session; **SA** = active superadmin; **None** = no authentication in the route (see §4).

| Route | Method | Auth | Purpose |
|---|---|---|---|
| `/api/auth/session` | POST | Session | Bootstrap profile for `{tenantId}` (or `platform`); claims invitations; returns `ok`/`no-profile`/`wrong-studio`. |
| `/api/auth/register` | POST | Session | Create the `users` profile (role company/professional/individual). 409 on duplicates. |
| `/api/fn/[name]` | POST | Session | Server-function dispatcher (§1). |
| `/api/admin/taxonomy` | GET/POST | SA | Download the Excel template, check whether tenant taxonomy reset is allowed, and import/reset a workbook for exactly one tenant. Reset is blocked when tenant-linked resources reference taxonomy. |
| `/api/admin/tenants/ensure-treasury` | POST | SA | Create the tenant treasury wallet with `openingCoins`. |
| `/api/admin/users/create-superadmin` | POST | SA | Create auth user + superadmin profile (`tenant_id platform`); claims pending invitation. |
| `/api/users/create-scoped` | POST | Session (company/professional) | `lookup`/`create` managed users. Professionals create individuals only; company can create professionals/individuals. Creates auth user, profile, wallet and welcome coins; sends Resend email; rolls back auth user on failure. |
| `/api/cron/notifications` | GET | `Bearer CRON_SECRET` | Runs expiry reminder jobs (bot hero, promotion, listing; 3 and 1 day windows) with dedupe markers and Resend email. `maxDuration` 300. Scheduled in `vercel.json` at `0 2 * * *` UTC. |
| `/api/public-profile/[tenantId]/[profileId]` | GET | None (public by design) | Public subset of a profile when UUID/tenant match. |
| `/api/mail/send` | POST | None | Send an email through Resend. |
| `/api/payments/razorpay/create-order` | POST | None | Create a Razorpay order (mock if `RAZORPAY_MODE=local`). |
| `/api/payments/razorpay/verify` | POST | None | Verify signature, fetch/capture payment, check order/amount. |
| `/api/payments/razorpay/fail` | POST | None | Failure callback (no-op). |
| `/api/assessments/generate-questions` | POST | None | Groq question generation (`questionCount` 1–100; 422 on bad AI output). |
| `/api/assessments/analyze-attempt` | POST | None | Groq analysis of submitted answers into a structured report. |
| `/api/bot/chat` | POST | None, 20/min/IP | Chat bot reply via Groq (503 without `GROQ_API_KEY`). |
| `/api/bot/retrieve` | POST | None, 40/min/IP | Keyword retrieval over prebuilt knowledge chunks. |
| `/api/bot/guest-log` | POST | None, 40/min/IP | Append guest conversation to `guest_logs` (tenant validated). |
| `/api/bot/referral` | POST, PATCH | None, 25/min/IP | Create a bot referral owned by the oldest superadmin; PATCH sets `referredEmail`. |
| `/api/test/groq`, `/test/razorpay/create-order`, `/test/razorpay/verify`, `/test/resend`, `/test/telegram` | – | None | Developer diagnostics. |

Razorpay credentials resolve per tenant/mode in `src/lib/payments/razorpay.ts` (tenant-specific env names, then global `RAZORPAY_{LIVE|TEST}_*`).

## 4. Security observations

- `mail/send`, payment routes, AI routes and `api/test/*` have no auth check; anyone can call them (cost/abuse, arbitrary mail). Recommend session checks, or disabling `api/test/*` in production.
- `test/resend` echoes the first 8 characters of the API key in its debug output.
- Rate limiting (`src/lib/rate-limit.ts`) is an in-memory per-IP map, per server instance only.
- `/api/admin/tenants/ensure-treasury` and `create-scoped` write wallets using the legacy id format in `create-scoped` (`wallet id = userId`) while functions use `{tenant}::{user}`.
- `bot/referral` PATCH does not verify ownership of the referral.
