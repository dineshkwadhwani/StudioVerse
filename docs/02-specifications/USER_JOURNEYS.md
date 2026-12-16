# StudioVerse — User Journeys

Replaces `docs/_archive/pre-supabase-2026-12/docs/02-specifications/pdfs/USER_JOURNEYS_COACHING_MVP.html`. Journeys match the Supabase-era implementation (email auth). URLs use `/{studio}/…`; examples use Coaching Studio. Each journey lists steps and the epic that specifies it. E2E coverage lives in `e2e/<role>/`.

## 0. Common: sign in and register (E19)
1. Open `/{studio}/auth` or click Login.
2. Returning user: email + password → dashboard.
3. First time / no password: "Use an email code" → enter 6-digit code → set password (≥8 chars).
4. No profile: choose role → name (+ company name) → register. Registration bonus coins arrive in the wallet; welcome email sent.
5. Forgot password: request code → verify → set new password.
6. Invited by a Company/Coach: sign in with the invited email; profile is claimed automatically.
Edge: account of another studio → "wrong studio" message.

## 1. Super Admin
**SA-1 Launch a studio (E20, E21, E23).** `/admin` sign-in → Tenants: create/configure wallet (opening treasury, registration bonus, referral reward, cashout minimum), mail, bot, search, development, lead fees, landing → ensure treasury → Seed Data (languages, taxonomy, competencies, packages) → activation checklist complete.
**SA-2 Publish platform content (E2–E4, E17).** Resources → create program/event/assessment, tag taxonomy, attach to tenants.
**SA-3 Configure monetization (E13, E14, E22).** Earning Packages: credit, promotion, listing, Bot Hero, lead fees.
**SA-4 Approve requests (E22, E24, E5).** Approve Requests: promotions, listings, Bot Hero (non-overlapping dates), coin requests, cashouts.
**SA-5 Support and audit (E15, E20).** Users (create company/superadmin), Wallet (assign coins, view ledger/treasury), Logs (audit, notification, guest leads), Orders.

## 2. Company
**CO-1 Build roster (E10).** Manage Users → add Coach / Individual → welcome email → they sign in.
**CO-2 Fund coaches (E5).** Wallet → approve Coach coin requests; buy credits via Buy Coins (E13).
**CO-3 Cohorts (E9).** Manage Cohort → name, pick coach, add ≥2 individuals → active → assign program/assessment to cohort (E7).
**CO-4 Publish and promote (E2, E3, E22).** Manage Resources → create program/event → buy listing/promotion.
**CO-5 Discover talent (E16).** Search → unlock lead (fee) → send intro message.
**CO-6 Development plan (E18)** for an associated individual (if enabled).

## 3. Professional (Coach / Trainer / Recruiter)
**PR-1 Onboard (E19, E6).** Register → complete profile to 100% (+5 coin reward).
**PR-2 Get coins (E5, E13).** Request coins from company, or buy credits via Razorpay.
**PR-3 Add clients (E10).** Manage Users → add Individual.
**PR-4 Assign (E7).** Activities → pick activity → search client → assign (coins debited) or recommend (free); remind for unstarted assessment; read AI report (E4).
**PR-5 Create content (E2–E4).** Manage Resources → create → request listing and promotion (E22).
**PR-6 Be the bot (E12, E22).** Promote Coach → choose Bot Hero package and dates → await approval → persona shown on bot.
**PR-7 Leads and messages (E16).** Search individuals → unlock → message; respond in Messages.
**PR-8 Earn and cash out (E24).** Content revenue accrues → Wallet → request cashout above minimum → Super Admin approves.
**PR-9 Refer (E11).** References → invite → coins when joined.

## 4. Individual (Coachee / Learner / Candidate)
**IN-1 Explore (E0).** Landing → browse programs/assessments/events; chat with bot; guest gives name+phone (lead captured).
**IN-2 Register and complete profile (E19, E6).** Registration bonus, profile reward.
**IN-3 Take an assigned activity (E7, E4).** Dashboard/My Activities → launch assessment → complete → view report.
**IN-4 Self-register (E7).** View All Activities → pick program/event → register (coins debited; buy more via Buy Coins).
**IN-5 Find a coach (E16).** Search → coach/company results → send intro message (locked until receiver unlocks).
**IN-6 Plan growth (E18).** Development Plan → objectives vs competencies → recommendations → finalise → track.
**IN-7 Refer a friend (E11).**

## 5. Cross-role scenarios
- **Coin chain:** SA assigns coins → Company approves Coach request → Coach assigns assessment (debit) → Individual completes → report visible to Coach (`e2e/cross-role/coin-transfer-e2e.spec.ts`).
- **Visibility chain:** Creator buys promotion → SA approves → promoted item sorts first on landing/search → expiry reminder email via cron.
- **Lead chain:** Individual messages Coach (locked) → Coach unlocks (fee) → treasury credited → conversation continues → Coach assigns activity.
