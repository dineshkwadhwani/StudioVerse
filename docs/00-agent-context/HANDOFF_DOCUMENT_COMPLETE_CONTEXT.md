# StudioVerse — Complete Handoff (Supabase state, Dec 2026)

Snapshot for a new engineer or agent. Code is truth; see [CODEBASE_CONTEXT.md](CODEBASE_CONTEXT.md) for the module map.

## Next-thread handoff

**Snapshot: 16 December 2026.** The user wants to address the outstanding findings **one at a time**. No finding has been remediated as part of the documentation work. Ask which item to tackle if the user has not selected one; G-01 (wallet policies) and G-02 (mail endpoint) were suggested as the first priorities.

- The persistent backlog is [TODO.md](../04-technical-stories/markdown/TODO.md), including the G-01–G-35 findings register. Session SQL todos were also created, but they are session-scoped; use the Markdown register in a new thread.
- The [security audit](../06-quality-testing/markdown/RULES_AUDIT_2026-12.md) records reported permissive wallet and tenant policies, unauthenticated endpoints, exposed diagnostic routes and client-side money flows. Treat findings and suggested fixes as leads to verify against current code and deployed configuration, not as proof of the current production state. Rotate the previously exposed Resend key and check deployment configuration; do not print or store secrets.
- The documentation refresh covers architecture, product epics E0–E24, technical stories T0–T6, deployment and testing. Historical material is under [`_archive`](../_archive/pre-supabase-2026-12/). The original executive document was not successfully snapshotted during the refresh and may need recovery from Git history.
- Outstanding documentation checks include the Razorpay environment-variable naming, auth-flow details, database specification and test-case counts; see G-28, G-29 and G-33–G-35 in the backlog. The prior pass checked Markdown links but did not independently verify every generated document or run application tests.
- Tenant creation's competency-framework dropdown and save flow were changed but the user has not confirmed the final behavior. The form may appear blank if a framework is selected before entering a tenant ID (G-24). Reproduce and verify before changing it.
- Before this handoff edit, the worktree was clean on `main` at commit `5b5380c` (`updated documentation`). Check Git status and history again in the new thread; do not assume earlier changes remain uncommitted.
- Do not assume a local dev server is still running, or that migration, dashboard settings, cutover, or production security have been verified since this snapshot.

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
| 6 | Idempotent ETL `scripts/migrate-firestore.mts`: 13 users, 14 wallets, 29 transactions, 67 storage objects, 0 Firebase URLs left |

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
