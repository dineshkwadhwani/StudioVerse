# Branding Tokens

Verified against `src/lib/tenant/branding.ts`, `src/modules/tenant` (BrandingProvider), `src/lib/tenant/seo.ts`, `src/app/globals.css`.

## 1. Tenant branding tokens

`extractBrandingTokens(config)` returns: `primaryColor`, `logo`, `displayName`, `subtitle`, `pageTitle`, `pageDescription`, `contactEmail`, `privacyPolicyPath`, `termsOfServicePath`, `faviconPath`. The type also has `primaryColorDark` and `primaryColorLight`, but they are **never populated** (consumers fall back to `primaryColor`).

| Tenant | primaryColor |
|---|---|
| coaching-studio | #01696f |
| training-studio | #1a56db |
| recruitment-studio | #7e3af2 |

## 2. CSS custom properties

`generateCSSCustomProperties` yields `--tenant-primary-color`, `--tenant-primary-color-dark`, `--tenant-primary-color-light`, `--tenant-display-name`, `--tenant-logo`. `BrandingProvider` writes them to `document.documentElement` in a `useEffect` (client-side, after hydration). `useBrandingTokens` exposes the tokens to components.

Current status: **no stylesheet or component consumes the `--tenant-*` variables** (only `branding.ts` references them). Studio colours in the UI come from the `--ed-*` tokens and component styles, so changing `primaryColor` alone does not retheme the app yet.

## 3. Global token sets (`globals.css`)

- `--sv-*` — umbrella (root `/`) dark theme: indigo `#6366F1`, violet `#8B5CF6`, cyan `#22D3EE`, background `#08080D`, plus surface/text variants.
- `--ed-*` — editorial light theme used by studio pages: `--ed-brand` `#0f6b95`, `--ed-brand-accent` `#2bb6d1`, `--ed-ink-*`, `--ed-bg-*`, border/shadow tokens.

These are shared across studios and are not yet per-tenant.

## 4. Assets and SEO

- Platform favicon: `src/app/favicon.ico`, generated from `public/sv_logo.png` at 16, 32, 48 and 256 pixels. Studio routes retain their own `icon.png` assets.
- Assets: `public/tenants/{id}/` — `logo.png`, `hero1-3.png`, `bot.png`, `coin.png`, plus `programs/`, `events/`, `tools/` image folders. Helper `tenantAssetPath(tenantId, file)` → `/tenants/{id}/{file}` (default `coaching-studio`).
- SEO: `buildTenantMetadata` in `seo.ts` produces title, description, Open Graph and Twitter metadata using `https://{domain}`; called from each tenant `layout.tsx`.

## 5. Recommended wiring (not yet implemented)

Map `--ed-brand` / `--ed-brand-accent` to `--tenant-primary-color` (and populate dark/light variants in `extractBrandingTokens`) so each studio themes from config.
