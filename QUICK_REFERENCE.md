# Quick Reference: StudioVerse Cheat Sheet

<!-- markdownlint-disable MD013 -->

Deeper context: [`docs/00-agent-context/CODEBASE_CONTEXT.md`](docs/00-agent-context/CODEBASE_CONTEXT.md). Index: [`docs/README.md`](docs/README.md). Backend is **Supabase**; code is truth.

## Roles

```text
superadmin    → Platform administrator (signs in at /admin only)
company       → Organization (studio label varies, e.g. "Training Company")
professional  → Coach / service provider
individual    → Learner / end user (e.g. "Coachee")
```

Source: `users.user_type` (Postgres, keyed by `auth.users.id`). The client mirrors it in `sessionStorage` (`cs_role`). Real enforcement is RLS + the `src/proxy.ts` role matrix + server functions.

```text
Company ── manages Professionals (users.associated_company_id) and Individuals
Professional ── manages Individuals (users.associated_professional_id)
Individual ── no managed users
```

## Where things live

| Need | Location |
|---|---|
| Route / layout | `src/app/<studio-id>/…`, superadmin `src/app/admin` |
| Feature UI | `src/modules/<feature>` (shared shells in `src/modules/app-shell`) |
| Data access | `src/services/*.service.ts` → `src/lib/db/firestore.ts` shim |
| Trusted logic | `src/server/functions/*` via `/api/fn/<name>` |
| Studio config | `src/tenants/<studio>/config.ts`, `src/config/studios/*` |
| Schema / RLS | `supabase/migrations/*.sql`, column map `src/lib/db/schema.generated.ts` |
| Seeds | `src/server/functions/admin`, `src/config/seeds.config.ts` |

## Manage pages

| Page | Path | Roles | File |
|---|---|---|---|
| Users | `/:studio/manage-users` | company, professional | `src/modules/users/pages/ManageUsersPage.tsx` |
| Wallet | `/:studio/manage-wallet` | all studio roles | `src/modules/wallet/pages/ManageWalletPage.tsx` |
| Cohorts | `/:studio/manage-cohorts` | company, professional | `src/modules/cohorts/pages/ManageCohortsPage.tsx` |
| Referrals | `/:studio/manage-referrals` | all studio roles | `src/modules/referrals/pages/ManageReferralsPage.tsx` |
| Programs / Events / Assessments | `/:studio/manage-{programs,events,assessments}` | company, professional | `src/modules/{programs,events,assessments}/pages/` |

The full route→role matrix is in `src/proxy.ts`. Page-level role checks only improve UX.

## Records: ownership and tenant scope

```typescript
ownershipScope: "platform" | "company" | "professional"
ownerEntityId: string | null   // company or professional id
createdBy: string              // user id
tenantId: string               // primary tenant (locked on edit)
tenantIds?: string[]           // secondary tenants
status / publicationState      // both must be "published" to show publicly

const isInTenantScope = (r, tenantId) => r.tenantId === tenantId || r.tenantIds?.includes(tenantId);
```

## Common patterns

- **Tiles:** `landingStyles.tile*` classes; details via `src/modules/activities/components/DetailModal.tsx` (`type: "program" | "event" | "tool"`).
- **Filters:** derive unique options with `useMemo`, render a `<select>` with an "all" option, filter with `useMemo`.
- **Scoped queries:** `listManagedUsersForCompany({ tenantId, companyId })`, `listManagedUsersForProfessional({ professionalId })`, `listPrograms(tenantId)`, `listEvents(tenantId)`.

## Client session keys

```text
cs_uid  cs_profile_id  cs_role  cs_name  cs_email  cs_phone
```

`cs_uid` is the Supabase auth user id. Set by the auth flows (`LoginRegisterModal`); treat them as UI hints, not authorisation.

## Calling a server function

```typescript
import { functions } from "@/services/firebase"; // handle accepted by the shim
import { httpsCallable } from "@/lib/db/functions";

const { data } = await httpsCallable<In, Out>(functions, "unlockLead")(input); // POST /api/fn/unlockLead
```

Errors arrive as `FunctionsError` with codes such as `permission-denied`, `invalid-argument`, `failed-precondition`.

## RLS example (replaces Firestore rules)

```sql
create policy cohort_members_delete on public.cohort_members for delete to authenticated
  using (app.is_superadmin()
    or (app.is_company() and (company_id = auth.uid() or company_id is null))
    or (app.is_professional() and professional_id = auth.uid())
    or added_by_user_id = auth.uid());
```

Helpers `app.is_superadmin()`, `app.is_company()`, `app.is_professional()` are defined in the RLS migration.

## Gotchas

- Tenants: app code uses `tenantId`/`tenantName`; SQL columns are `id`/`name`; extras live in `tenants.data jsonb`.
- OTP codes can be 6–8 digits (Supabase setting); don't hard-code 6.
- A superadmin in a studio login is signed out and pointed to `/admin`.
- New image host → `next.config.ts` `remotePatterns`.
- Schema change → new migration + `node scripts/gen-db-schema.mjs`.

## Commands

```bash
npm run dev | npm run build | npx tsc --noEmit | npm test | npm run sanity
```
