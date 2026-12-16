# StudioVerse — Executive Product Document (v2, refreshed Dec 2026)

Platform: Next.js 16 App Router + TypeScript on Vercel; **Supabase** (Postgres, Auth, Storage) as backend; Resend email; Razorpay payments; Groq LLM.
Pre-Supabase version: `docs/_archive/pre-supabase-2026-12/`. Epic detail: `docs/03-product-epics/markdown/README.md`.

## 1. Vision
StudioVerse is a multi-tenant platform for **professional-development marketplaces**. One codebase powers branded "studios" where companies and professionals publish programs, events and assessments, and individuals discover, take and track them — with a coin economy, AI assistance and marketplace visibility products.

## 2. Studios (tenants)
| Studio | Domain | Company / Professional / Individual labels | Notes |
|---|---|---|---|
| Coaching Studio | coachingstudio.in | Coaching Company / Coach / Coachee | Flagship; AI bot ("Coach Dinesh"), Promote Coach, curated taxonomy |
| Training Studio | training-studio.in | Training Company / Trainer / Learner | AI coach flag off |
| Recruitment Studio | recruitment-studio.com | Recruitment Agency / Recruiter / Candidate | Same shell, own config |

Studio differences are config-driven (`src/tenants/*`, `tenants` table). Platform references use "StudioVerse"; "Coaching Studio" only for the coaching tenant.

## 3. Roles
`superadmin` (platform operator, cross-tenant), `company`, `professional`, `individual` — stable ids; labels vary by studio. One account per email across studios.

## 4. Feature catalogue
| Area | Capability | Epic |
|---|---|---|
| Acquisition | Branded landing, carousels, contact form, bot, legal | E0, E12 |
| Identity | Email+password, email OTP, registration, invitations | E19 |
| Shell | Role menus, dashboard, responsive UI | E1, E8 |
| Catalogue | Programs, Events, Assessments with taxonomy | E2–E4, E17 |
| Assessment engine | 6 interactive renderers, AI question generation, AI reports | E4 |
| Delivery | Assign, recommend, self-register, cohorts, development plans | E7, E9, E18 |
| People | Managed users, profiles, public profile, referrals | E6, E10, E11 |
| Discovery | Universal search, paid lead unlock, intro messages | E16 |
| Economy | Coin wallet, treasury, credit purchase (Razorpay), cashout | E5, E13, E14, E24 |
| Visibility products | Listing, Promotion, Bot Hero | E22 |
| Communications | Email notifications, daily expiry cron | E15 |
| Operations | Super Admin portal, tenant config, competency frameworks, seeds, audit | E20, E21, E23 |

## 5. Business model
Coins are the internal currency. Revenue: credit sales (INR), platform content, creator content, listing/promotion/Bot Hero fees, lead and message unlock fees, with creator cashout above a per-tenant minimum. See E14.

## 6. Current state (Dec 2026)
- **Migration complete:** Firebase → Supabase (schema in `supabase/migrations/`, 8 migrations; Firestore-compat adapters retained in `src/lib/db`).
- **Shipped:** all epics E0–E24 at "Done" or "Partial" per index; three studios routable.
- **Verification assets:** Playwright e2e suites by role (`e2e/`), vitest (`tests/`).
- **Top risks / next priorities:**
  1. Move remaining money-moving client logic to server functions (assignments, promotion charge, coin purchase crediting, dev plan finalise) and add Razorpay webhook (E13, E23).
  2. Production-harden: rate limiting across instances, disable `/api/test/*`, RLS test suite (E8, E12).
  3. Training/Recruitment content: taxonomy, competency seeds, legal pages, landing copy (E17, E21, E0).
  4. Payout automation and tax handling for cashout (E24); marketplace commission (E14).
  5. Native mobile wrapper and PWA (E1) — not started.

## 7. Out of scope today
Marketplace commission splits, SMS/push notifications, real-time chat, native apps, social login/MFA, bulk user import.
