# Epic Index

Epics describe **implemented** behaviour (code is the source of truth). Pre-Supabase originals: `docs/_archive/pre-supabase-2026-12/docs/03-product-epics/markdown/`.
Status legend: **Done** = shipped in code · **Partial** = shipped with notable gaps (see epic) · **Not built**.
Roles: SA = Super Admin, CO = Company, PR = Professional (Coach/Trainer/Recruiter), IN = Individual (Coachee/Learner/Candidate), V = visitor.

| Epic | Title | Status | Owner roles |
|---|---|---|---|
| [E0](E0.md) | Public Landing Site and Deployment | Done | V, SA |
| [E1](E1.md) | App Shell, Dashboard and Responsive Experience | Done (no native wrapper) | CO, PR, IN, SA |
| [E2](E2.md) | Program Management and Catalogue Publishing | Done | SA, CO, PR, IN |
| [E3](E3.md) | Event Management and Publishing | Done | SA, CO, PR, IN |
| [E4](E4.md) | Tools Management and Assessment Engine | Done | SA, CO, PR, IN |
| [E5](E5.md) | Wallet and Coins | Done | SA, CO, PR, IN |
| [E6](E6.md) | Profile, Completion and Public Profile | Done | IN, PR, CO, SA |
| [E7](E7.md) | Activity Assignment, Recommendation, Self-Registration | Done | CO, PR, IN |
| [E8](E8.md) | Access Control and Role-Based Menus | Done (Partial tests) | All |
| [E9](E9.md) | Cohort Management | Done | CO, PR, IN |
| [E10](E10.md) | Manage Users for Company and Professional | Done | SA, CO, PR |
| [E11](E11.md) | Referrals and Guest Lead Log | Done | CO, PR, IN, SA |
| [E12](E12.md) | Tenant AI Bot (Studio + Professional) | Done | V, PR, SA |
| [E13](E13.md) | Buying Credits (Packages, Orders, Razorpay) | Done (Partial crediting) | CO, PR, IN, SA |
| [E14](E14.md) | Revenue Models and Monetization | Done (Partial) | SA, CO, PR |
| [E15](E15.md) | Notifications and Scheduled Reminders | Done | SA, all |
| [E16](E16.md) | Universal Search, Lead Unlock and Messaging | Done | CO, PR, IN, SA |
| [E17](E17.md) | Taxonomy Management | Done | SA, CO, PR |
| [E18](E18.md) | Development Plans | Done (tenant flag) | IN, PR, CO |
| [E19](E19.md) | Authentication: Password + Email OTP, Registration, Session | Done | V, all roles |
| [E20](E20.md) | Super Admin Portal | Done | SA |
| [E21](E21.md) | Tenant Management, Configuration, Competency Frameworks | Done (Partial onboarding) | SA |
| [E22](E22.md) | Listing, Promotion and Bot Hero Packages & Approvals | Done | PR, CO, SA |
| [E23](E23.md) | Trusted Server Functions, Seed Data, Audit Logging | Done (Partial migration) | SA, Engineering |
| [E24](E24.md) | Creator Earnings, Cashout and Tenant Treasury | Done (Partial payout) | PR, CO, SA |

Covered inside existing epics (no separate epic): messaging/leads → E16; cohorts → E9; bot → E12; public profile → E6; notification cron → E15; coin orders/Razorpay per-studio → E13.

Related specs: `../../02-specifications/StudioVerse_Executive_Product_Document_v2.md`, `USER_JOURNEYS.md`, `MENU_AND_NAVIGATION.md`.
