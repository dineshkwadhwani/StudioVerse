# Seed Data Context

How reference data is seeded in the Supabase-based StudioVerse. Code truth: `src/server/functions/admin/*`, `src/config/seeds.config.ts`, `src/config/competency-templates.ts`, `src/modules/admin/SeedDataPage.tsx`.

## Mechanism

- Seeds are **server functions** (superadmin only), invoked from the superadmin portal at `/admin` (Seed Data page) through `httpsCallable` → `POST /api/fn/<name>`.
- Registry: `src/server/functions/admin/index.ts`. Catalogue shown in the UI: `SEED_SCRIPTS` in `src/config/seeds.config.ts`.
- All seeds are **idempotent** (insert missing, skip existing) and return counts such as `{added, skipped}`.
- Tenant-scoped seeds take a `tenantId`; data is written through the DB shim into Postgres tables (`languages`, `categories`, `competency`, `earning_packages`, …).

## Seed catalogue

| Function | Writes | Notes |
|---|---|---|
| `seedLanguages` | `languages` | 30 major languages, read back as one set for dropdowns |
| `seedTaxonomyFromXlsx` | `categories` | Categories → sub-categories → topics, from `src/server/seed-data/StudioVerse_CoachingStudio_Master_Taxonomy.xlsx`; scoped by tenant |
| `seedCompetencies` | `competency` | 5 templates from `COMPETENCY_TEMPLATES`; ids `${tenantId}__<template-id>` |
| `seedCreditPackages` | `earning_packages` (+ `coin_packages`) | Coin packages (Starter, Player, Champion, Pro, Elite) |
| `seedListingPackages` | `earning_packages` / `listing_packages` | Free listing packages for program, assessment, event |
| `seedPromotionPackages` | `promotion_packages` | Free promotion packages |
| `seedBotPackages` | `earning_packages` / `bot_hero_packages` | Bot hero packages |
| `seedLeadPackages` | lead config | Company, coach, individual lead packages |
| `seedEarningPackages` | `earning_packages` | Umbrella: one row per tenant (`tenant_id` PK) holding credit, listing and bot packages |

Lead fees live in `tenants.lead_config`, not in package rows. Service helpers `list*FromEarning(tenantId)` read the consolidated row first and fall back to the per-collection tables.

## Competency templates

Defined in `src/config/competency-templates.ts` (`COMPETENCY_TEMPLATES`): `corporate-professional-recommended`, `capability-based`, `learning-journey`, `leadership-executive-competencies`, `simple-universal`.

- Frameworks are per tenant. The tenant form in the superadmin portal lists the templates even when the tenant id is blank or nothing is seeded yet; on save it runs `seedCompetencies(tenantId)` and re-keys the selected framework to `${tenantId}__<suffix>` (stored in `tenants.competency_framework`).
- Known edge: choosing a framework before typing the tenant id can look blank in the dropdown, but the saved value is re-keyed correctly.

## New tenant bootstrap order

1. Create the tenant in `/admin` (writes `tenants`; extras in `tenants.data`).
2. Seed languages, taxonomy, competencies, then packages (credit, listing, promotion, bot, lead).
3. Verify per-studio Razorpay env vars and tenant mail/wallet/referral configs.
4. See `docs/05-deployment/` for the launch runbooks.

## Scripts

- `scripts/seed-languages.mjs` — CLI language seed.
- `scripts/bootstrap-superadmin.mjs` — create a superadmin (`tenant_id='platform'`); not needed once one exists.
- `scripts/migrate-firestore.mts` — one-off Firestore→Supabase ETL (idempotent; never combine `--skip-storage` with `--apply`).
- `scripts/reset-firestore-test.mjs` — legacy Firebase reset, not applicable to Supabase.

## Adding a new seed

1. Create `src/server/functions/admin/seedX.ts` exporting a handler (`FnRegistry` type in `src/server/functions/types.ts`), guarding with the superadmin role check and returning `{added, skipped}`.
2. Register it in `admin/index.ts`.
3. Add an entry to `SEED_SCRIPTS` and surface it in `SeedDataPage`.
4. Keep seed data in `src/config/` (shared) or `src/server/seed-data/` (files), not in components.
