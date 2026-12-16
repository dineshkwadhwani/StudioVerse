# Authentication and Access Control

Supabase Auth is the identity provider. Sign-in is **email OTP** (primary) or **email + password** (after the user has set one). There is no phone/SMS login and no Firebase Auth.
Sources: `src/services/auth.service.ts`, `src/modules/auth/components/LoginRegisterModal.tsx`, `src/modules/admin/SuperAdminPortal.tsx`, `src/app/api/auth/{session,register}/route.ts`, `src/lib/auth/*`, `src/lib/supabase/*`, `src/proxy.ts`, `supabase/migrations/…02_rls.sql`, `…05_auth_claim_invitation.sql`.

## 1. Identities and roles

- One Supabase auth user and shared `public.users` profile per email. Test-stage multi-studio support stores each studio role and status in `tenant_memberships`; the original `users.tenant_id` is not the membership authority.
- Migrations `20260101000009` through `20260101000015` have been applied to the test database only. Synthetic end-to-end checks verified shared identity and studio-scoped roles, wallets, transactions and assessment attempts; do not deploy to production until the remaining workflows are verified.
- Admin studio-role, status and association edits target the selected membership. Some legacy consumers still read those fields from `users` and require verification before production.
- Legacy pending cohort links are not backfilled. Historical treasury utilization may require reconciliation, and cashout approval still queues a payout placeholder rather than sending a payout.
- Internal roles (stable; `STUDIO_ROLES` in `src/lib/auth/types.ts`): `superadmin`, `company`, `professional`, `individual`. UI labels come from tenant config (`roles.*`, e.g. Coaching: Coaching Company / Coach / Coachee; Training: Training Company / Trainer / Learner; Recruitment: Recruitment Agency / Recruiter / Candidate).
- Self-registration is limited to `company`, `professional`, `individual` (`REGISTERABLE_ROLES`). Superadmins are created only by a trusted path (section 6). Superadmin profiles use `tenant_id = 'platform'`.
- `users.status` (`active`/`inactive`) is checked during session bootstrap and by the proxy and server functions.

## 2. Studio sign-in (`/{tenant}/auth`, `LoginRegisterModal`)

Client facade: `src/lib/auth/client.ts` exposes a Firebase-shaped `auth.currentUser`, `onAuthStateChange` and `signOut` over `@supabase/ssr`'s browser client (cookie session). `getIdToken()` returns the Supabase access token.

### 2.1 Email code (OTP)

1. `sendEmailOtp(email)` → `supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: true } })`. Emails are trimmed/lower-cased; `isValidEmail` is a simple regex.
2. User enters the code. The input allows up to **8 digits** (`maxLength=8`) and requires **≥ 6** before submit (`otp.length < 6` is rejected), so 6–8 digit OTPs are supported. `verifyEmailOtp` → `verifyOtp({ type: 'email' })`.
3. After verification: if the account has **no password set** (`user_metadata.password_set !== true`) or the user is in forgot-password mode, the UI shows the **set-password gate** (section 3); otherwise `completeSignIn()`.
4. Error text is mapped by `friendlyAuthError` (rate limit, expired/invalid code, wrong password, weak/same password). Raw Supabase errors are not shown.

### 2.2 Email + password

`signInWithPassword(email, password)` then `completeSignIn()`. Wrong credentials: "Incorrect email or password. If you have not set a password yet, use an email code." Minimum password length is 8 (`MIN_PASSWORD_LENGTH`).

### 2.3 `completeSignIn()` — session bootstrap

Calls `POST /api/auth/session` with `{ tenantId }` (section 5) and branches on the result:

| Result | Behaviour |
|---|---|
| `no-profile` | Shows registration (role, name, phone, company name for companies, position). Register → `POST /api/auth/register`. |
| `wrong-studio` | Error: "already registered with a different studio". |
| `ok` + role `superadmin` | Signs out and shows a link to `/admin` (superadmins cannot use the studio login). |
| `ok` | If `claimed` (invitation just claimed) → `issueRegistrationBonusForUser`; else `ensureWalletExists`. Wallet failures are non-fatal. Profile mirrored into `sessionStorage` (`cs_uid, cs_profile_id, cs_role, cs_name, cs_email, cs_phone`) and the browser redirects to `/{base}/dashboard`. |

### 2.4 Registration (`POST /api/auth/register`)

Requires a verified session (cookie or `Authorization: Bearer`). Body: `tenantId, userType, fullName, phone?, companyName?, position?`. Validates studio (`getTenantConfigById`), role (`isRegisterableRole`), name, and company name for companies. The email always comes from the session, never the body. Phone is normalised (10 digits → `+91…`). Inserts with the **service role** (`status active`, `assignment_eligible true`, `data.companyPosition`). Errors: 409 if already registered or the email exists in another studio (unique violation `23505`). After success the client issues the registration bonus (`issueRegistrationBonus` function) and processes referrals (`processReferralJoinWithTreasury`), both non-fatal.

### 2.5 Invitation claim

Company/professional-created users are invited (`invitations` table, or created directly via `/api/users/create-scoped`). On first OTP sign-in for the invited email, `/api/auth/session` calls RPC `claim_invitation(user_id, email, tenant_id)` (service role only) which creates the `users` row from the newest `pending` invitation for that tenant+email, marks it `claimed`, and links earlier assignments by `assignee_email`.

## 3. Password gate and forgot password

- Password state is a flag in auth user metadata: `password_set = true`, written by `setUserPassword(password)` → `auth.updateUser({ password, data: { password_set: true } })` (needs the fresh session just created by OTP).
- **First sign-in by code** → gate "Create Your Password" (min 8 chars + confirmation via `validateNewPassword`) → then `completeSignIn()`.
- **Forgot password**: "Forgot password?" on the password form switches to code mode with `resetMode = true` (title "Forgot Password"). After the OTP is verified the gate is forced ("Reset Password"), the new password is saved, then the user signs in. There is no separate reset-link email or recovery URL.
- Same gate/reset logic exists in the superadmin portal.

## 4. Superadmin portal (`/admin`)

- Route `src/app/admin/page.tsx` (client-only dynamic import of `SuperAdminPortal`). `/admin` is a **global path** in the proxy (no tenant rewrite, no role check); access control is the portal's own bootstrap plus RLS/server checks.
- Sign-in uses the same OTP / password / set-password / reset flows, then `bootstrapSession("platform")`. Only a profile with `user_type = 'superadmin'` is accepted; otherwise "No active superadmin registration found for this email."
- On `tenantId = "platform"`, `/api/auth/session` returns `no-profile` for non-superadmins.
- Superadmin creation: `POST /api/admin/users/create-superadmin` (active superadmin only) creates/reuses a confirmed auth user, writes the `users` row (`tenant_id 'platform'`) and claims a matching pending superadmin invitation. First superadmin per environment: `node scripts/bootstrap-superadmin.mjs <email> "<Full Name>"` (service role).
- Portal sections (manage tenants, users, programs/events/assessments, packages, requests, logs, seeds) call services and `/api/fn/*` functions; every privileged function re-checks `requireSuperadmin`.

## 5. `POST /api/auth/session`

Request `{ tenantId }` (a studio id or `platform`); caller identified by `requireAuthUser` (Bearer token, else cookie session). Steps: reject unknown studio (400) → load profile by `auth.uid` → if none, `claim_invitation` → `no-profile` if still none → reject inactive profiles → platform requires superadmin → non-superadmin must match `tenant_id` else `wrong-studio` → update `last_login_at` → return `{ status:'ok', profile:{ id, tenantId, role, name, email, phone }, claimed }`. Types: `SessionBootstrapResult` in `src/lib/auth/types.ts`. Uses the service-role client.

## 6. Server-side identity helpers

| Helper | Use |
|---|---|
| `src/lib/supabase/server.ts` `createSupabaseServerClient()` | Cookie-bound client for route handlers/server components. |
| `src/lib/supabase/proxy.ts` `resolveProxyAuth(request, tenantId)` | In `proxy.ts`: validates the session with `auth.getUser()` (not just decoding cookies), reads the user's role and tenant under RLS, and permits non-superadmins only in their assigned tenant. Returns `{ role, applyCookies }` so refreshed cookies are copied to the response. |
| `src/lib/auth/server.ts` `requireAuthUser(request)` | Bearer access token (validated via admin `auth.getUser(token)`) or cookie session. |
| `src/lib/supabase/admin.ts` / `src/server/db.ts` | Service-role client / document store (bypasses RLS; server only). |
| `src/server/auth-admin.ts` | `ensureAuthUserByEmail` (create confirmed user or reuse), `deleteAuthUser` (cleanup on failure). |

Assignment contact lookup uses `POST /api/users/directory` with `mode: "assignment-contact"`.
It verifies an active membership in the selected studio and matches an exact email or the
last ten phone digits. Company and professional members can find active studio members;
individuals can find only themselves. It does not depend on general directory search settings.

## 7. Route protection matrix (`src/proxy.ts`)

The proxy runs on all paths except `/_next/static`, `/_next/image`, `favicon.ico`; it **bypasses** `/api/*`, `/_next/*`, static file extensions and `/admin`. For a request whose effective path is `/{tenantId}/{routeKey}/…` with a known tenant and a `routeKey` below, it resolves the role and:

- no valid session or no profile role → redirect to `/{tenantId}/auth`;
- role not allowed → redirect to `/{tenantId}/dashboard`.

| routeKey | superadmin | company | professional | individual |
|---|:-:|:-:|:-:|:-:|
| dashboard | ✔ | ✔ | ✔ | ✔ |
| manage-wallet | ✔ | ✔ | ✔ | ✔ |
| buy-coins | ✔ | ✔ | ✔ | ✔ |
| my-activities | ✔ | ✔ | ✔ | ✔ |
| manage-referrals | ✔ | ✔ | ✔ | ✔ |
| manage-users | ✔ | ✔ | ✔ | – |
| manage-cohorts | ✔ | ✔ | ✔ | – |
| assigned-activities | ✔ | ✔ | ✔ | – |
| manage-programs | ✔ | ✔ | ✔ | – |
| manage-events | ✔ | ✔ | ✔ | – |
| manage-assessments | ✔ | ✔ | ✔ | – |
| request-coins | ✔ | – | ✔ | – |

Other studio routes (`profile`, `messages`, `search`, `development-plan`, `manage-resources`, `create-program`, `create-event`, `assign-activity`, `promote-coach`, `view-all-activities`, `tools`, `programs`, `events`, `activities`) are **not** in the proxy matrix; they are gated in the UI (role-based menu from `modules/activities/config/menuConfig.ts`, per-tenant `searchConfig`/`developmentConfig`/referral flags) and, for data, by RLS and server functions. The proxy is a navigation guard, not the security boundary.

## 8. Authorization layers (defence in depth)

1. **Proxy** — navigation guard above (tenant host rewrite, role redirect).
2. **RLS** — all data access from the browser uses the user's JWT; policies use `app.is_superadmin()/is_company()/is_professional()`; `guard_user_columns` blocks self privilege escalation (role, tenant, email). See `DATABASE_SPECIFICATION.md` §4.
3. **Server functions / API routes** — trusted logic re-derives the caller from the token and loads the profile with the service role (`FnCaller.profile`), then enforces role, status and tenant match. See `API_AND_SERVER_FUNCTIONS_REFERENCE.md`.
4. **Tenant isolation** — sign-in and trusted functions resolve an active membership for the requested studio. The test-stage database changes require further RLS and end-to-end verification before isolation can be relied upon in production.

## 9. Environment variables (names only)

`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (browser + proxy), `SUPABASE_SERVICE_ROLE_KEY` (server only). OTP email delivery, OTP length/expiry, rate limits and the email template are configured in the Supabase dashboard (Auth settings), not in this repo.

## 10. Known gaps (for follow-up, not documented as features)

- Proxy covers only the routes in §7; other authenticated pages rely on client checks.
- `src/services/firebase.ts` still calls `initializeApp` with `NEXT_PUBLIC_FIREBASE_*` (a stub handle for the shim); no Firebase Auth is used.
