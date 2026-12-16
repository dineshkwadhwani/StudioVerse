# White-Label Foundation

StudioVerse is white-label: one codebase, one `TenantConfig` per studio. Studio differences are configuration, not forked code. Verified against `src/types/tenant.ts`, `src/tenants/*`, `src/lib/tenant/*`.

## 1. Tenants

| Tenant id | Domain | Primary | Roles (company / professional / individual) | aiCoach | events | assessments |
|---|---|---|---|---|---|---|
| `coaching-studio` | coachingstudio.in | #01696f | Coaching Company / Coach / Coachee | yes | yes | yes |
| `training-studio` | training-studio.in | #1a56db | Training Company / Trainer / Learner | no | yes | yes |
| `recruitment-studio` | recruitment-studio.com | #7e3af2 | Recruitment Agency / Recruiter / Candidate | no | no | yes |

Superadmin is labelled "Super Admin" everywhere; internal role ids never change.

## 2. Where configuration lives

- `src/tenants/{id}.ts` — `TenantConfig` (name, domain(s), branding, role labels, feature flags, wallet defaults, landing content, legal paths, mail templates, bot config). `src/tenants/index.ts` exports `TENANT_CONFIGS` and `getTenantConfigById`. Each tenant folder has `notification-templates.json`.
- `tenants` table — runtime status (`active`/inactive), `root_context`, `wallet_config`, `lead_config`, `mail_config`, bot config; edited by superadmin. `TenantGate` uses it for "Under Construction"/offline states.
- Coaching-only config: `legal` paths, `mailTemplates`, `botConfig` (persona "Coach Dinesh", message cap 5), tool label "Assessment Centre", `terms-of-service` and `promote-coach` pages.
- `src/config/studios/*.config.ts` is legacy and unused (domains differ); do not extend.

## 3. Resolution

1. Host → tenant: `resolveTenantByHost` in `src/lib/tenant/routing.ts` (strips port/`www.`, domain or subdomain match), used by `src/proxy.ts` to rewrite to `/{tenant}/…`.
2. Client: `src/lib/tenant/resolver.ts` — `NEXT_PUBLIC_TENANT_ID` or `NEXT_PUBLIC_STUDIO_TYPE` (coaching/training/recruitment), else browser hostname.
3. Each `app/{tenant}/layout.tsx` provides `TenantProvider`; code reads config through `useTenant`/`useTenantByContext`.

## 4. Isolation

Profiles carry `tenant_id`; sign-in rejects a mismatch (`wrong-studio`). Data rows carry `tenant_id`; server functions compare actor tenant to the request. Wallets and treasuries are per tenant (`treasury::{tenant}`). Storage uses tenant-prefixed paths; public assets under `public/tenants/{id}/`.

## 5. Adding a studio

1. Add `src/tenants/{id}.ts`, register in `src/tenants/index.ts`, add `notification-templates.json`.
2. Add `src/app/{id}/layout.tsx` and `page.tsx` (copy an existing studio and its page tree).
3. Add assets in `public/tenants/{id}/` (logo, hero1–3, bot, coin).
4. Extend the proxy's tenant list/domain mapping via config (`resolveTenantByHost` reads configs); add the domain in Vercel.
5. Insert the `tenants` row, then run superadmin seeds (languages, taxonomy, competencies, six package types) and `ensure-treasury` for the tenant.
6. Register Resend sender domain and per-tenant Razorpay keys if needed.

## 6. Guidelines

No studio-specific strings in shared components; use tenant config. Landing copy stays in tenant config / landing-content service, separate from the authenticated app shell.
