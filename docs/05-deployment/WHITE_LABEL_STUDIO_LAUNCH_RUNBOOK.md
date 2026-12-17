# StudioVerse White-Label Studio Launch Runbook

## Purpose

Use this runbook to launch one new studio tenant safely and consistently.

This repository is now tenant-config-driven. New studio onboarding should require:

- tenant config
- tenant assets
- tenant notification templates
- tenant route folder
- optional custom domain mapping

No feature code duplication is required.

## Preconditions

- You have final studio branding assets:
  - `logo.png`
  - `bot.png`
  - `coin.png`
  - `hero1.png`, `hero2.png`, `hero3.png`
  - `icon.png` (tenant route-root favicon for Next.js App Router)
- You have approved role labels and terminology for the studio.
- You have DNS/domain ownership if launching with a custom domain.
- You have a superadmin account for `/admin` and access to the Vercel and Supabase dashboards.
- You have tenant-specific Razorpay credentials for both payment flows (buy coins and cashout payout).

## Razorpay Env Convention (Single Deployment)

StudioVerse runs all tenants in one deployment. Razorpay credentials are resolved at runtime using the tenant id.

Tenant id to env prefix examples:

- `coaching-studio` -> `COACHING_STUDIO`
- `training-studio` -> `TRAINING_STUDIO`
- `recruitment-studio` -> `RECRUITMENT_STUDIO`

Required envs per tenant and mode:

- `RAZORPAY_<TENANT_PREFIX>_TEST_API_KEY`
- `RAZORPAY_<TENANT_PREFIX>_TEST_KEY_SECRET`
- `RAZORPAY_<TENANT_PREFIX>_LIVE_API_KEY`
- `RAZORPAY_<TENANT_PREFIX>_LIVE_KEY_SECRET`

Examples:

- `RAZORPAY_COACHING_STUDIO_TEST_API_KEY`
- `RAZORPAY_COACHING_STUDIO_TEST_KEY_SECRET`
- `RAZORPAY_COACHING_STUDIO_LIVE_API_KEY`
- `RAZORPAY_COACHING_STUDIO_LIVE_KEY_SECRET`

Mode selection:

- `RAZORPAY_MODE=test`
- `RAZORPAY_MODE=live`
- `RAZORPAY_MODE=local` (local mock checkout)

## Weekly Launch Checklist

### 1) Create tenant config

1. Copy `src/tenants/coaching-studio/config.ts` to `src/tenants/<new-tenant-id>/config.ts`.
2. Update the following values:
   - `id`
   - `name`
   - `domain`
   - `roles`
   - `labels`
   - `theme` (logo, colors)
   - `branding` (app display, favicon)
   - `landingContent.heroImages`
   - legal links
3. Keep role keys unchanged: `superadmin`, `company`, `professional`, `individual`.
4. Do not point shared metadata at a global favicon override; each tenant route now owns its own `icon.png` file.

### 2) Add tenant notification templates

1. Copy `src/tenants/coaching-studio/notification-templates.json` to `src/tenants/<new-tenant-id>/notification-templates.json`.
2. Replace all tenant-specific copy with the new studio brand text.

### 3) Register tenant in the tenant registry

1. Edit `src/tenants/index.ts`.
2. Add import for the new config.
3. Add the new config to `TENANT_CONFIGS`.

### 4) Add tenant public assets

1. Create `public/tenants/<new-tenant-id>/`.
2. Add:
   - `logo.png`
   - `bot.png`
   - `coin.png`
   - `hero1.png`, `hero2.png`, `hero3.png`
3. Confirm all config asset paths match exactly.

### 4A) Add tenant route-root icon metadata

1. Create `src/app/<new-tenant-id>/icon.png`.
2. Use the tenant-specific favicon/app icon image that should appear in the browser tab.
3. Keep favicon ownership in the tenant route tree; do not reintroduce a shared `icons` override in metadata generation.

### 5) Create tenant app routes

1. Copy `src/app/coaching-studio/` to `src/app/<new-tenant-id>/`.
2. In copied route files, switch tenant config imports to `src/tenants/<new-tenant-id>/config`.
3. Ensure each route uses shared modules from `src/modules/app-shell` or feature modules.
4. Ensure the copied route tree includes the tenant `icon.png` file.
5. Do not create tenant-specific module duplicates under `src/modules/`.

### 6) Domain routing setup (if custom domain)

1. Add the domain to deployment platform.
2. Ensure host resolution maps to the new tenant via existing tenant resolver logic.
3. Validate direct domain access rewrites to `/<new-tenant-id>` paths.
4. For Training Studio's `trainingstudio.in` alias, attach both the apex and `www` domains to the Vercel project, verify DNS and TLS certificates, and deploy. Page requests are internally rewritten while retaining the studio domain; `training-studio.in` remains a separate configured domain.

### 7) Data and admin readiness (Supabase)

1. Sign in at `/admin` as superadmin (email + password, or OTP).
2. Create the tenant (`tenants` row) with the **same `id` as the code registry** (`src/tenants/<new-tenant-id>`): name, domain, root context, status `inactive`. The superadmin portal shows `tenantId`/`tenantName`; the DB columns are `id`/`name`.
3. Pick a **competency framework template** (5 available, `src/config/competency-templates.ts`); on save the frameworks are seeded and keyed `<tenantId>__<template>`. Re-seed via Seed Data if needed.
4. Run **Seed Data** for the tenant: earning, credit, promotion, listing, bot-hero and lead packages; languages; and taxonomy via the downloadable Excel template. Taxonomy upload targets one tenant at a time; reset is blocked when resources in that tenant reference its taxonomy.
5. Ensure the **treasury wallet** `treasury::<tenantId>` exists (`/api/admin/tenants/ensure-treasury` / `backfillTenantTreasuryWallets`); opening balance = `wallet_config.superAdminOpeningCoins` (default 100000 when unset).
6. Configure landing, wallet, mail, bot, lead, search, referral and development settings; verify notification toggles and template lookup (`src/tenants/<id>/notification-templates.json`).
7. Complete the **activation checklist** (mail, wallet, bot, at least one published resource); only then set status `active`.

### 7A) Auth, mail and payments for the new studio

1. **Supabase Auth → URL configuration:** add the studio domain to the redirect/allow list.
2. **Mail identity:** auth OTP mail is sent from the shared `thestudioverse.in` sender (Supabase SMTP via Resend). For tenant-branded app mail set `mail_config.fromEmail/fromName` only to addresses on a domain **verified in Resend**; otherwise sends fail.
3. **Razorpay:** add the four env vars per the convention above on Vercel, then redeploy (see `SUPABASE_PROD_ROLLOUT_RUNBOOK.md` §5).
4. **Users:** the first Company/Professional can self-register (email OTP) or be invited; invited users claim by email at first sign-in (`claim_invitation`). Superadmins sign in at `/admin` only.

### 8) Validation gates before release

Run:

```bash
npm run build
npx tsc --noEmit
```

Then manually validate:

1. Landing page renders with new brand.
2. Auth page works.
3. Email OTP and password login both work for a new test user; superadmin `/admin` login works.
3a. Dashboard, programs, tools, events, wallet, and profile pages load.
4. Buy coins/request coins flow uses new tenant branding.
5. Notification emails use new tenant template content.
6. Bot widget uses new tenant bot persona assets.
7. Domain-based routing resolves correctly.

## Fast Smoke Test Matrix

- Unauthenticated:
  - `/<new-tenant-id>`
  - `/<new-tenant-id>/auth`
- Authenticated (company/professional/individual):
  - `/<new-tenant-id>/dashboard`
  - `/<new-tenant-id>/programs`
  - `/<new-tenant-id>/tools`
  - `/<new-tenant-id>/events`
  - `/<new-tenant-id>/manage-wallet`
  - `/<new-tenant-id>/buy-coins`
  - `/<new-tenant-id>/messages`
  - `/<new-tenant-id>/profile`

## Common Pitfalls

- Adding tenant-specific feature code duplication instead of reusing shared modules.
- Forgetting to register tenant in `src/tenants/index.ts`.
- Asset path mismatches between config and `public/tenants/<new-tenant-id>/`.
- Copying routes but leaving old tenant config imports.
- Domain DNS configured but host not mapped to tenant.
- Tenant row id differs from the code registry id (tenant resolves in code but admin settings are not found).
- Mail `fromEmail` on a domain not verified in Resend (OTP works; app mail fails).
- Razorpay env vars set for the wrong tenant prefix or `RAZORPAY_MODE` unset.
- Forgetting to add the new domain to Supabase Auth redirect URLs.

## Rollback Plan

If launch fails:

1. Remove tenant from `TENANT_CONFIGS` in `src/tenants/index.ts`.
2. Remove `src/app/<new-tenant-id>/` routes.
3. Remove `src/tenants/<new-tenant-id>/` config/templates.
4. Remove `public/tenants/<new-tenant-id>/` assets.
5. Re-run `npm run build` to confirm repository stability.
6. In `/admin`, set the tenant `inactive` (do not delete rows that hold wallets/ledger entries). Remove DNS/Vercel domain mapping.

## Definition of Done

A new studio is launch-ready when:

- it builds and deploys without code changes outside config/routes/assets
- all tenant pages resolve correctly
- branding/text/notifications are tenant-correct
- domain routing works
- role-based access and wallet flows behave as expected
- treasury wallet exists with the configured opening balance and the activation checklist is complete
