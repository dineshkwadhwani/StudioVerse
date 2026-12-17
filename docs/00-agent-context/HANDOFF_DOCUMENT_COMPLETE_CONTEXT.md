# StudioVerse — Complete Handoff (Supabase state, Dec 2026)

Snapshot for a new engineer or agent. Code is truth; see [CODEBASE_CONTEXT.md](CODEBASE_CONTEXT.md) for the module map.

## Next-thread handoff

**Snapshot: 17 December 2026.** The user wants to move on to other work quickly and revisit legacy-record reconciliation and real cashout payouts later. Both are recorded as P0 items 11–12 in [TODO.md](../04-technical-stories/markdown/TODO.md).

### Latest: JSONB core-field normalization

- Audited all 27 public tables with a general-purpose `data` JSONB column. Migrations `20260101000017`–`20260101000024` moved core fields into typed columns across cohorts, content, assignments, identities, commerce, ledger and auxiliary records. Existing rows were reconciled during application; wallet balances were unchanged. The user authorized migration of the configured database and stated that its users were test users; a separate test project was not established.
- JSON remains intentionally for nested configuration and snapshots, optional role-specific profile data, legacy aliases, source-specific audit metadata and unknown extensions. A cohort member's identifier can refer to a pending invitation, so it is not universally a user foreign key. See the [normalization plan](../01-architecture/JSONB_NORMALIZATION_PLAN.md) and [database specification](../01-architecture/DATABASE_SPECIFICATION.md) for classifications and details.
- Assignment guards, membership claim functions and treasury refund logic were updated alongside their columns; the schema map was regenerated and the user directory updated to read typed profile fields. The independent migrations were applied out of numerical order to the configured database, but are numbered for fresh databases. Do not blindly reapply them to the configured database.
- **Rollout risk:** the database has already been migrated, but no application deployment was performed. Older application builds still expect migrated fields in JSON and must not write to the migrated database. Coordinate deployment of the updated application, including its generated schema map and directory route, before resuming writes; verify actual deployment state.
- Final validation passed: production build, TypeScript, targeted ESLint, 287 application unit tests and focused post-migration ledger, invitation-claim and cohort checks (8 tests). Migration-specific rollback tests were run before application. The full `npm test` did not pass because seven legacy Firestore rules suites require an unavailable emulator; some older migration tests also assume an earlier database schema and cannot be run unchanged against the migrated database.

### Earlier: registration and verification email

- Restored a visible **New here? Register** entry in the studio sign-in modal. New users verify their email and set a password before choosing a studio-specific role; an authenticated user without membership also reaches role selection. Existing invitation and membership resolution remains in place.
- The new [registration browser tests](../../e2e/registration.spec.ts) passed both mocked scenarios; the auth membership and tenant-session unit tests passed (29 tests), as did TypeScript and targeted ESLint. No real registration or email delivery was tested in that run.
- Supabase Auth sends verification emails independently of tenant mail settings. The user set the shared SMTP sender name to **StudioVerse**; this was verified in the dashboard for the project configured locally. Application notifications instead use the tenant's configured sender.
- The user requested studio-specific verification email subjects but deferred the work until after a demo. It is recorded as **G-36** in [TODO.md](../04-technical-stories/markdown/TODO.md). Native template/redirect mapping versus a custom email hook remains undecided. No subject templates or auth hooks were changed.
- The earlier duplicate local Resend key entry was commented out; do not assume the local environment value matches Supabase SMTP or deployment configuration. Never disclose or commit credentials.

### Studio identity and isolation

- One email has one Supabase Auth identity and one shared `users` profile. Each studio has its own `tenant_memberships` row for role, status and associations; wallets, transactions, assessment attempts and reports are studio-scoped. The original `users.tenant_id` and role are legacy fields, not the membership authority.
- Registration, invitation claiming, sign-in, session/proxy handling and trusted function dispatch use the selected active membership. Client requests carry `X-Studio-Id`; RLS checks the selected studio and membership rather than trusting the header alone. Superadmins remain global and use `/admin`.
- Managed-user invitations can associate an existing studio member or create a pending invitation. Delivery status is surfaced; a pending invitation remains if delivery fails, and reusing it does **not** resend the email. No real invitations or payments were sent during validation.
- Wallet, assignment, promotion/listing, Bot Hero and development-plan financial mutations use trusted server functions. Superadmin membership edits and cohort saves use scoped trusted operations; private program/event reads are restricted. See [AUTH_AND_ACCESS.md](../01-architecture/AUTH_AND_ACCESS.md) and [API_AND_SERVER_FUNCTIONS_REFERENCE.md](../01-architecture/API_AND_SERVER_FUNCTIONS_REFERENCE.md).
- Migrations `20260101000009`–`20260101000015` were previously applied to the user-designated database and the generated DB schema was refreshed. They cover memberships, cohort/invitation linking, RLS, atomic shim updates, admin membership edits, treasury/refund accounting and private catalog reads. Do not blindly reapply them to that database. A separate test project was not established; application deployment was not performed or verified.
- By the user's explicit request, 13 non-superadmin test accounts and authorized linked records were deleted earlier; the superadmin was retained. Re-create users through invitations when ready. Do not repeat deletion without explicit authorization.

### Earlier verification and remaining work

- Synthetic end-to-end checks verified one identity with different studio roles, separate wallets/transactions/assessment attempts and reports, cross-user and cross-studio denial, and creation and isolation of a private Training Studio program. Synthetic records were removed and cleanup verified. The Training Studio landing URL returned HTTP 200.
- `npx tsc --noEmit`, `npm run build` and `npm run test:unit` passed in the earlier run, with 226 passing tests and 21 DB tests skipped by default. The 21 database tests were run separately as rollback-only migration checks before their respective migrations were applied and passed. Some migration tests assume an unapplied baseline; do not rerun them blindly against the already-migrated database.
- Full `npm test` did not pass: seven legacy Firestore rules suites require an unavailable emulator. These are legacy tests, not the Supabase RLS checks above.
- Before production, reconcile legacy pending cohort-invitation links and historical treasury utilization; cashout approval currently queues a placeholder, not a real payout. Existing legacy role/status consumers, remaining access paths and real email/payment workflows still need verification. See the [backlog](../04-technical-stories/markdown/TODO.md) and [security audit](../06-quality-testing/markdown/RULES_AUDIT_2026-12.md); older audit findings may now be partially addressed in test and must be checked against current code and deployed configuration.
- Tenant creation's competency-framework dropdown and save flow were changed earlier but the final behavior has not been confirmed by the user; see G-24. The original executive document was not successfully snapshotted during the documentation refresh and may need recovery from Git history.
- Check Git status, deployment state and the local server again in a new thread; do not assume this snapshot remains current.

## 1. Product

Multi-tenant platform (StudioVerse) with three studios — Coaching, Training, Recruitment — sharing one app-shell. Roles: superadmin, company, professional, individual. Product detail: `docs/02-specifications/StudioVerse_Executive_Product_Document_v2.md`, epics in `docs/03-product-epics/markdown/`.

## 2. Migration history

Firebase → Supabase, phases 0–6 complete:

| Phase | Result |
|---|---|
| 0–2 | Firebase audit, Supabase clients, schema/RLS/storage migrations 01–08 |
| 3 | Email OTP auth (Resend SMTP on `thestudioverse.in`), later password login |
| 4 | Firestore-compatible shim in `src/lib/db/*` so services stayed unchanged |
| 5 | Server functions at `/api/fn/[name]` (wallets, messaging, content, admin), Postgres trigger for treasury returns |
| 6 | Historical ETL `scripts/migrate-firestore.mts`: 13 users, 14 wallets, 29 transactions, 67 storage objects, 0 Firebase URLs left. These are historical counts, not current test-database counts. |

Post-migration fixes: Supabase image host in `next.config.ts`; OTP accepts 6–8 digits; studio login directs superadmins to `/admin` via a link; password + forgot-password flows; tenants `tenantId`/`tenantName` aliasing and `tenants.data jsonb` (migration 08); competency templates moved to `src/config/competency-templates.ts` with seed-on-save in the tenant form.

## 3. Architecture snapshot

```
Browser ─ React modules ─ services ─ DB shim ─ Supabase (PostgREST + RLS)
                      └── httpsCallable ─ /api/fn/<name> ─ src/server/functions ─ Postgres RPC/service role
Proxy (src/proxy.ts): tenant + role routing; /admin global
Cron: /api/cron/notifications (daily 02:00 UTC, CRON_SECRET)
```

## 4. Operating the system

- Local: `.env.local` with Supabase URL/anon/service keys and `SUPABASE_CONNECTION_STRING` (pooler). `npm run dev`; superadmin portal at `/admin`.
- Superadmin account is already provisioned (profile `user_type='superadmin'`, `tenant_id='platform'`); `scripts/bootstrap-superadmin.mjs` creates one if needed.
- Migrations: apply SQL in `supabase/migrations/` to the database; regenerate `src/lib/db/schema.generated.ts` afterwards. The Supabase CLI isn't configured (no `config.toml`).
- Supabase dashboard: set *Email OTP Length* (6 or 8) and keep SMTP on Resend; OTP email rate limits show as "Too many attempts".
- Deploy: Vercel; set Supabase, Resend, Razorpay (per studio) and `CRON_SECRET` env vars. Runbooks in `docs/05-deployment/`.

## 5. Known gaps / next steps

See the [findings and gaps register](../04-technical-stories/markdown/TODO.md#findings--gaps-register-work-one-by-one) for the current queue and priorities. Phase 7 covers testing and hardening; Phase 8 covers cutover and legacy Firebase cleanup. Do not remove migration dependencies until cutover is complete and their use has been checked.

## 6. Where to find things

Index of all docs: `docs/README.md`. Seeds: [SEED_CONTEXT.md](SEED_CONTEXT.md). Test packs: `docs/06-quality-testing/markdown/`. Progress: `docs/08-progress-tracking/`. Archive: `docs/_archive/pre-supabase-2026-12/`.
