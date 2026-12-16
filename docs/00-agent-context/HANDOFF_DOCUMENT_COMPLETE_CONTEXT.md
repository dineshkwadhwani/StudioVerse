# StudioVerse — Complete Handoff (Supabase state, Dec 2026)

Snapshot for a new engineer or agent. Code is truth; see [CODEBASE_CONTEXT.md](CODEBASE_CONTEXT.md) for the module map.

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

Post-migration fixes: Supabase image host in `next.config.ts`; OTP accepts 6–8 digits; superadmins redirected to `/admin`; password + forgot-password flows; tenants `tenantId`/`tenantName` aliasing and `tenants.data jsonb` (migration 08); competency templates moved to `src/config/competency-templates.ts` with seed-on-save in the tenant form.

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

1. Wallet RLS is permissive — harden with RPCs (Phase 7).
2. App mail domain (`coachingstudio.in`) vs auth mail domain (`thestudioverse.in`) should be unified.
3. Remove legacy Firebase artefacts (`functions/`, `firestore.rules`, `storage.rules`, `firebase.json`, emulator rule tests) and the `firebase` npm packages once the ETL is no longer needed.
4. Confirm the final tenant-form behaviour for competency frameworks.
5. Rotate any secret that has been exposed.

## 6. Where to find things

Index of all docs: `docs/README.md`. Seeds: [SEED_CONTEXT.md](SEED_CONTEXT.md). Test packs: `docs/06-quality-testing/markdown/`. Progress: `docs/08-progress-tracking/`. Archive: `docs/_archive/pre-supabase-2026-12/`.
