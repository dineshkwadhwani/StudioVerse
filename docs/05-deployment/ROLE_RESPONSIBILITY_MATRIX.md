# StudioVerse — Role Responsibility Matrix

**Roles:** SA = Super Admin · C = Company · P = Professional · I = Individual  
**Legend:** ✓ = Full access · ◐ = Partial / scoped · — = Not permitted

---

## How To Use This Matrix

This document is permission-oriented. Use it to answer who can do what.

For end-to-end regression order and testable flows, use the companion journey document:

- `docs/06-quality-testing/markdown/SUPERADMIN_AND_LANDING_TEST_JOURNEYS.md`

## Code-Trace Notes For Testing

The following workflow notes were revalidated from code paths in May 2026 and re-checked after the Supabase migration (December 2026) and should be treated as part of the current responsibility model when planning tests.

- Tenant activation readiness is derived from `mail_config`, `wallet_config.cashout`, `bot_config`, and whether at least one published resource exists for the tenant (columns on the `tenants` table).
- Landing-page runtime toggles currently control Programs, Tools, and Events section visibility, labels, intros, and carousel limits.
- SuperAdmin invitation-based user creation does not immediately create a wallet for invited users; wallet creation and treasury impact occur when the invited user claims and completes registration.
- Company and Professional scoped user creation does create the user, wallet, and initial wallet transaction immediately in the server route (`/api/users/create-scoped`, service role).
- Profile completion, assignment eligibility, and the 100% profile completion reward are computed during `saveUserProfile()`.
- Non-SuperAdmin publishing and promotion flows depend on listing and promotion packages, and they enter approval queues instead of going live immediately.

## 1. Authentication & Registration

| Operation | SA | C | P | I |
|---|:---:|:---:|:---:|:---:|
| Self-register as Company | — | ✓ | — | — |
| Self-register as Professional | — | — | ✓ | — |
| Self-register as Individual | — | — | — | ✓ |
| Super Admin account created via service-role bootstrap (`scripts/bootstrap-superadmin.mjs`) or by another superadmin | ✓ | — | — | — |
| Login by email OTP | ✓ (via `/admin`) | ✓ | ✓ | ✓ |
| Login by email + password | ✓ (via `/admin`) | ✓ | ✓ | ✓ |
| Set / reset own password (OTP-verified) | ✓ | ✓ | ✓ | ✓ |
| Sign in through a studio modal | — (redirected to `/admin`) | ✓ | ✓ | ✓ |
| Claim a pending invitation on first sign-in (by email) | — | ✓ | ✓ | ✓ |

---

## 2. Tenant Management

| Operation | SA | C | P | I |
|---|:---:|:---:|:---:|:---:|
| Create tenant | ✓ | — | — | — |
| Edit tenant metadata (name, slug) — `tenants.id/name` (shim exposes `tenantId`/`tenantName`) | ✓ | — | — | — |
| Configure landing page sections (on/off, labels, limits) | ✓ | — | — | — |
| Configure wallet settings (opening coins, referral coins, cashout min) | ✓ | — | — | — |
| Configure mail settings (from email, from name) | ✓ | — | — | — |
| Configure bot settings (visibility, persona, message cap) | ✓ | — | — | — |
| Tenant activation checklist (gates `active` status) | ✓ | — | — | — |
| Choose / seed competency framework template | ✓ | — | — | — |
| Seed reference data (packages, taxonomy, languages) | ✓ | — | — | — |

---

## 3. User Management

| Operation | SA | C | P | I |
|---|:---:|:---:|:---:|:---:|
| Create user of any role platform-wide | ✓ | — | — | — |
| Create Professional user (scoped to company) | ✓ | ✓ | — | — |
| Create Individual user (scoped to coach) | ✓ | ✓ | ✓ | — |
| View all users platform-wide | ✓ | — | — | — |
| View own managed professionals | — | ✓ | — | — |
| View own managed individuals | — | ✓ | ✓ | — |
| Edit any user | ✓ | — | — | — |
| Edit own profile | ✓ | ✓ | ✓ | ✓ |
| Delete user | ✓ | — | — | — |
| Auto-provision new user during assignment | ✓ | ✓ | ✓ | — |

---

## 4. Programs

| Operation | SA | C | P | I |
|---|:---:|:---:|:---:|:---:|
| Create program | ✓ | ✓ | ✓ | — |
| Edit program | ✓ | ◐ own | ◐ own | — |
| Publish / unpublish program | ✓ | ◐ own | ◐ own | — |
| Delete program | ✓ | — | — | — |
| View published programs | ✓ | ✓ | ✓ | ✓ |
| Request promotion to marketplace | — | ✓ | ✓ | — |
| Approve / deny promotion request | ✓ | — | — | — |

---

## 5. Events

| Operation | SA | C | P | I |
|---|:---:|:---:|:---:|:---:|
| Create event | ✓ | ✓ | ✓ | — |
| Edit event | ✓ | ◐ own | ◐ own | — |
| Publish / unpublish event | ✓ | ◐ own | ◐ own | — |
| Delete event | ✓ | — | — | — |
| View published events | ✓ | ✓ | ✓ | ✓ |
| Request promotion to marketplace | — | ✓ | ✓ | — |
| Approve / deny promotion request | ✓ | — | — | — |

---

## 6. Assessments (Tools)

| Operation | SA | C | P | I |
|---|:---:|:---:|:---:|:---:|
| Create assessment | ✓ | — | — | — |
| Edit assessment | ✓ | — | — | — |
| Add / edit questions | ✓ | — | — | — |
| Generate questions via AI | ✓ | — | — | — |
| Publish / unpublish assessment | ✓ | — | — | — |
| Delete assessment | ✓ | — | — | — |
| View published assessments | ✓ | ✓ | ✓ | ✓ |
| Take an assigned assessment | — | — | — | ✓ |
| View own assessment report | ✓ | ✓ | ✓ | ✓ |
| View any assessment report | ✓ | — | — | — |

---

## 7. Assignments

| Operation | SA | C | P | I |
|---|:---:|:---:|:---:|:---:|
| Assign activity to an individual | ✓ | ✓ | ✓ | — |
| Assign activity to a cohort | ✓ | ✓ | ✓ | — |
| Recommend an activity | ✓ | ✓ | ✓ | — |
| Cancel assignment | ✓ | ◐ own | ◐ own | — |
| View all assignments platform-wide | ✓ | — | — | — |
| View assignments I created (as assignor) | ✓ | ✓ | ✓ | — |
| View my assigned activities (as assignee) | ✓ | ✓ | ✓ | ✓ |
| Mark assignment in progress / complete | ✓ | ✓ | ✓ | ✓ |

---

## 8. Cohorts

| Operation | SA | C | P | I |
|---|:---:|:---:|:---:|:---:|
| Create cohort | ✓ | ✓ | ✓ | — |
| Edit cohort metadata | ✓ | ◐ own | ◐ own | — |
| Add members to cohort | ✓ | ◐ own | ◐ own | — |
| Remove members from cohort | ✓ | ◐ own | ◐ own | — |
| Assign cohort to activity | ✓ | ✓ | ✓ | — |
| View cohorts | ✓ | ◐ own | ◐ own | — |
| Delete cohort | ✓ | — | — | — |

---

## 9. Wallet — Coins

| Operation | SA | C | P | I |
|---|:---:|:---:|:---:|:---:|
| View own wallet balance | ✓ | ✓ | ✓ | ✓ |
| View transaction history | ✓ | ✓ | ✓ | ✓ |
| View all wallets platform-wide | ✓ | — | — | — |
| Assign coins to any user | ✓ | — | — | — |
| Buy coins via Razorpay | — | ✓ | ✓ | ✓ |
| Create coin packages | ✓ | — | — | — |
| Edit / delete coin packages | ✓ | — | — | — |
| Request coins from company | — | — | ◐ independent only | — |
| Approve / deny coin request | ✓ | ◐ own professionals | — | — |
| Request cashout | — | ✓ | ◐ independent only | — |
| Approve / deny cashout request | ✓ | — | — | — |
| Receive registration bonus coins | — | — | ✓ | ✓ |
| Receive referral bonus coins | ✓ | ✓ | ✓ | ✓ |

---

## 10. Referrals

| Operation | SA | C | P | I |
|---|:---:|:---:|:---:|:---:|
| Create referral (invite coach / individual / company) | ✓ | ✓ | ✓ | ✓ |
| View own referrals | ✓ | ✓ | ✓ | ✓ |
| View all referrals platform-wide | ✓ | — | — | — |
| Send referral reminders | ✓ | — | — | — |
| Track referral status (referred → reminded → joined) | ✓ | ✓ | ✓ | ✓ |

---

## 11. Bot Hero

| Operation | SA | C | P | I |
|---|:---:|:---:|:---:|:---:|
| Create / edit bot hero packages | ✓ | — | — | — |
| Submit bot hero request | — | — | ✓ | — |
| View own bot hero requests | — | — | ✓ | — |
| View all bot hero requests | ✓ | — | — | — |
| Approve / deny bot hero request | ✓ | — | — | — |
| Active bot hero featured on landing page | — | — | ◐ if approved | — |

---

## 12. Bot Chat

| Operation | SA | C | P | I |
|---|:---:|:---:|:---:|:---:|
| Chat with studio bot (tenant-configured) | ✓ | ✓ | ✓ | ✓ |
| Chat with professional bot | ✓ | ✓ | ✓ | ✓ |
| Configure bot persona / visibility | ✓ | — | — | — |

---

## 13. Promotions & Listing Packages

| Operation | SA | C | P | I |
|---|:---:|:---:|:---:|:---:|
| Create / edit promotion packages | ✓ | — | — | — |
| Create / edit listing packages | ✓ | — | — | — |
| Request content promotion | — | ✓ | ✓ | — |
| Approve / deny promotion request | ✓ | — | — | — |
| View promotion package catalogue | ✓ | ✓ | ✓ | — |

---

## 14. Approvals & Admin Requests

| Operation | SA | C | P | I |
|---|:---:|:---:|:---:|:---:|
| View pending coin requests | ✓ | ◐ own professionals | — | — |
| View pending cashout requests | ✓ | — | — | — |
| View pending bot hero requests | ✓ | — | — | — |
| View pending promotion requests | ✓ | — | — | — |
| Approve / deny coin request | ✓ | ◐ own professionals | — | — |
| Approve / deny cashout request | ✓ | — | — | — |
| Approve / deny bot hero request | ✓ | — | — | — |
| Approve / deny promotion request | ✓ | — | — | — |

---

## 15. Reports & Analytics

| Operation | SA | C | P | I |
|---|:---:|:---:|:---:|:---:|
| Platform-wide stats dashboard (tenants, users, coins, referrals) | ✓ | — | — | — |
| View own activity completion stats | ✓ | ✓ | ✓ | ✓ |
| View assignments created stats | ✓ | ✓ | ✓ | — |
| View guest bot interaction logs | ✓ | — | — | — |
| View all coin orders | ✓ | — | — | — |
| View own coin orders | — | ✓ | ✓ | ✓ |

---

## 16. Landing Page & Public Content

| Operation | SA | C | P | I |
|---|:---:|:---:|:---:|:---:|
| Browse public programs / events / assessments | ✓ | ✓ | ✓ | ✓ |
| View tenant landing page (unauthenticated) | ✓ | ✓ | ✓ | ✓ |
| Configure landing page content | ✓ | — | — | — |
| Bot hero featured on landing | — | — | ◐ if active | — |

---

## Test Focus Areas By Responsibility

These are the highest-value regression clusters to run against the matrix above.

| Focus Area | Primary Roles | What must be validated |
|---|---|---|
| Tenant bootstrap | SA | Tenant doc saves, activation checklist gates, treasury wallet exists, settings propagate to landing and wallet flows |
| User creation and onboarding | SA, C, P | Allowed creator scope, association fields, invitation vs immediate wallet creation, registration bonus behavior |
| Landing-page controls | SA, guest, signed-in users | Section toggle behavior, labels/intros, published/promoted resource visibility, auth CTA behavior |
| Wallet governance | SA, C, P | Treasury visibility, wallet balances, request approval effects, ledger entries, company-to-coach transfer behavior |
| Resource lifecycle | SA, C, P | Draft vs published vs pending approval, listing package dependency, promotion package dependency, landing-page surfacing |
| Approval operations | SA, C | Coin, cashout, listing, promotion, and bot hero decisions update status and dependent balances correctly |
| Profile readiness | C, P, I | Profile update persistence, completion %, assignment eligibility, profile-photo effects, reward issuance at 100% |

## Summary Count

| Category | SA | C | P | I |
|---|:---:|:---:|:---:|:---:|
| Tenant Management | 7 | 0 | 0 | 0 |
| User Management | 8 | 4 | 3 | 1 |
| Content (Programs + Events + Assessments) | 21 | 8 | 8 | 4 |
| Assignments & Cohorts | 15 | 11 | 11 | 3 |
| Wallet & Coins | 13 | 7 | 6 | 3 |
| Referrals | 5 | 4 | 4 | 4 |
| Bot Hero & Chat | 9 | 2 | 5 | 2 |
| Approvals | 8 | 3 | 0 | 0 |
| Reports | 6 | 3 | 3 | 2 |

---

## 17. Search, Messaging & Leads (E16)

| Operation | SA | C | P | I |
|---|:---:|:---:|:---:|:---:|
| Universal search (scope per tenant `searchConfig`) | ✓ | ✓ | ✓ | ◐ no Individuals category |
| Send intro message | — | ✓ | ✓ | ✓ |
| Read messages addressed to me (RLS: sender or receiver only) | ✓ own | ✓ own | ✓ own | ✓ own |
| Unlock lead / message (coin fee; treasury credited by trigger) | — | ✓ | ✓ | ✓ |
| Configure lead fees | ✓ | — | — | — |

## 18. Development Plans (E18)

| Operation | SA | C | P | I |
|---|:---:|:---:|:---:|:---:|
| Create plan for a subject in own association | ✓ | ✓ | ✓ | — |
| View plan (subject, creator, associated company/professional) | ✓ | ◐ | ◐ | ◐ own |
| Delete plan | ✓ | — | — | — |
| Change plan identity fields (tenant/creator/subject) | — | — | — | — (immutable trigger) |

## Enforcement Reality (Supabase, December 2026)

Permissions above are the **product intent**. Where each is enforced:

| Layer | Mechanism |
|---|---|
| Route access | `src/proxy.ts` `PROTECTED_ROUTE_RULES` (role from `users.user_type` after `supabase.auth.getUser()`) |
| Row access | RLS policies + `app.is_superadmin()/is_company()/is_professional()` (`supabase/migrations/…02_rls.sql`) |
| Column protection | `guard_user_columns` (non-superadmins cannot change `id`, `user_type`, `tenant_id`, `email`, `legacy_firebase_uid`), `guard_plan_immutables`, `guard_coin_request_update` |
| Trusted logic | `/api/fn/[name]` handlers (wallet rewards, treasury, leads, content create/update, seeding) and `/api/users/create-scoped` |
| UI | Menus/labels from tenant config |

Known places where RLS is **weaker than intent** (tracked in `docs/06-quality-testing/markdown/RULES_AUDIT_2026-12.md`): wallet/ledger client writes, `programs`/`events`/`assessments` writable by any signed-in user, cross-tenant reads (no tenant predicate), open `users_select`. Do not rely on RLS alone for the "—" cells in sections 4–9 until Phase 7 hardening lands; the UI/proxy and server functions enforce them today.

---

*Refreshed against code — December 2026 (Supabase)*
