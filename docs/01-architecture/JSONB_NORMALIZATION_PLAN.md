# JSONB core-field normalization

## Goal and scope

Audit every public table with a general-purpose `data` JSONB column. Move core
business fields into appropriately typed relational columns, while retaining
JSONB for genuinely flexible, nested or tenant-specific configuration. Preserve
existing records, application behavior, tenant isolation and financial history.
Apply and verify changes only on the configured Supabase database; application
deployment is a separate operation. A separate test project was not established.

## Initial inventory

On the configured database, 27 public tables have a `data` JSONB column.
The following grouping identifies where to investigate, not an exhaustive field
classification. An empty table can still have active application writers.

| Area | Tables | Initial observations |
|---|---|---|
| Cohorts | `cohorts`, `cohort_members`, `cohort_assignments` | Cohort name, status, owner, creator, professional and member count are JSON fields. Member identity may be a pending invitation ID rather than an existing user ID. |
| Content and assignments | `programs`, `events`, `assessments`, `assignments` | Core columns already exist; descriptions and other fields remain in JSON. Assignment cost and cohort references need special attention because policy guards refer to JSON. |
| Identity and configuration | `users`, `tenant_memberships`, `invitations`, `tenants` | User profiles contain many optional, role-specific fields. Tenant notification settings are nested configuration; not every field belongs in a core table. |
| Commerce and ledger | `coin_orders`, `coin_requests`, `cashout_requests`, `wallet_transactions`, `bot_hero_requests`, `program_promotion_requests` | Preserve monetary values and transaction semantics exactly. Treasury triggers inspect ledger JSON and must be updated together with any promoted fields. |
| Packages | `coin_packages`, `promotion_packages`, `listing_packages`, `bot_hero_packages` | Legacy tables may be empty while newer package storage is consolidated elsewhere. Audit actual reads and writes before migrating them. |
| Other | `bot_knowledge`, `development_plans`, `lead_unlocks`, `messages`, `notification_dispatch_markers`, `referrals` | Determine fields and constraints from types, services, functions and SQL, not just current rows. |

The initial test-data inventory found non-empty JSON in 12 tables:
`assessments`, `assignments`, `cohort_members`, `cohorts`, `coin_orders`,
`events`, `invitations`, `programs`, `tenant_memberships`, `tenants`, `users`
and `wallet_transactions`. This is a point-in-time observation, not an exhaustive
inventory of supported fields.

## Implementation sequence

1. Inventory declared fields, all readers and writers, SQL functions, triggers,
   RLS policies and indexes for every table. Classify each field as typed core,
   retained flexible data, legacy alias, or unresolved. Document its type,
   optionality, existing formats and authoritative source.
2. Design additive, ordered migrations after the existing cohort migration
   `20260101000016`. Validate historical data and reject incompatible values
   explicitly; do not silently cast, discard, default or overwrite conflicts.
   Plan rollback and preserve unknown JSON keys.
3. Backfill columns and reconcile every promoted field against its source.
   Update all dependent SQL, policies, functions, services and the
   Firestore-compatible shim together. Avoid two independently writable copies
   of the same field; remove a JSON key only once all consumers use the column.
4. Apply constraints, indexes and foreign keys only where the actual lifecycle
   supports them. In particular, cohort member identifiers can represent
   pending invitations; they cannot all be treated as user foreign keys.
5. Test migration and rollback against representative legacy and new records,
   including nulls, invalid values, duplicate/conflicting fields, empty tables,
   concurrent writes and repeat execution. Verify cohort invitation claiming,
   tenant access and wallet/treasury accounting. Use synthetic data and
   rollback-only database tests before persistent application.
6. Apply verified migrations to the configured database, regenerate
   `src/lib/db/schema.generated.ts`, reconcile data and run targeted application
   and security checks. Record any unresolved exceptions without exposing
   personal data or credentials.
7. Update the database specification, compatibility-layer guidance and handoff
   with the actual migrated fields and remaining JSON; do not describe the
   migration as complete until all scoped tables have been classified.

## Applied stages

Migration `20260101000017_content_core_columns.sql`
has been applied to the configured database: language, descriptions,
details and video URL for programs and events, and language, descriptions,
context, benefit and prompts for assessments. The migration preserves unrelated
JSON and original update timestamps. Existing test rows were reconciled inside
the migration transaction. The remaining fields and tables, including cohorts,
were not covered by that stage. Migration `20260101000018_cohort_core_columns.sql`
then moved cohort identity, status, ownership and count fields and cohort-member
identity and added time to columns. Cohort save and invitation-claim functions
were updated and verified; existing cohort and member rows were reconciled.
Migration `20260101000019_cohort_assignment_columns.sql` moved cohort-assignment
activity, assigner and credit-count fields to typed columns. The table was empty
on the configured database; the migration was also tested with synthetic batch data
and rejected invalid legacy types. Migration `20260101000023_activity_auxiliary_columns.sql`
promoted scalar placement metadata and core fields for bot requests, development
plan aggregates, lead unlocks, messages, notification dispatch markers and
referrals. All existing affected rows were reconciled inside the transaction;
nested development-plan documents and placement snapshots remain in JSON to
preserve the existing document-store contract. Migration
`20260101000022_commerce_core_columns.sql` promoted core fields for coin
orders, coin and cashout requests, and the four legacy package tables. It was
reconciled against all existing rows and tested with synthetic data even for
empty tables. Migration `20260101000020_assignment_ledger_columns.sql` promoted
assignment fields, the cashout-to-transaction reference and treasury protocol
metadata, updating guards and refund logic in the same migration. Migration
`20260101000021_identity_core_columns.sql` promoted membership invitation
provenance and updated both membership-creation paths. Migration
`20260101000024_user_profile_columns.sql` promoted common profile strings; the
directory route now reads the corresponding columns.

Each stage was tested in a rollback transaction and reconciled against the
configured database before commit. Wallet balances were also checked unchanged
for the ledger stage. Migration numbers remain ordered for a fresh database;
the independent stages were applied in a different order to the configured
database.

## Table classification

All 27 overflow tables were reviewed against their schema and application
writers, including currently empty tables. Every table retains `data` for
unknown or backward-compatible extensions.

| Tables | Core fields | JSON retained intentionally |
|---|---|---|
| `cohorts`, `cohort_members`, `cohort_assignments` | Cohort identity, ownership, membership, activity and counts | Unknown extensions; member IDs can represent invitations |
| `programs`, `events`, `assessments` | Content, publishing and scalar promotion/listing fields | Nested placement charge and package snapshots |
| `assignments` | Participants, activity, credits, cost and cohort references | Legacy identifiers and unknown extensions |
| `users` | Identity, contact, status and shared profile strings | Legacy aliases, optional role-specific profile fields and arrays |
| `tenant_memberships`, `invitations` | Studio role, associations, invitation identity and lifecycle | Optional role-specific position and legacy aliases |
| `tenants` | Tenant identity, status, domain and named configuration columns | Nested notification settings and tenant-specific configuration |
| `coin_orders`, `coin_requests`, `cashout_requests` | Parties, amounts, payment, decision and transaction references | Unknown and provider-specific extensions |
| `coin_packages`, `listing_packages`, `promotion_packages`, `bot_hero_packages` | Legacy package identity, price, duration, status and audit fields | Unknown extensions; consolidated package arrays remain in `earning_packages` |
| `wallet_transactions` | Ledger identity, amount, source, links and treasury protocol fields | Source-specific audit metadata, including reversal and creator details |
| `bot_hero_requests` | Requester, package, credits, dates, status and decisions | Unknown extensions |
| `development_plans` | Tenant, subject, creator, editors, names and objective status | Nested objective and plan aggregates required by the existing document contract |
| `lead_unlocks`, `messages`, `notification_dispatch_markers`, `referrals` | Parties, content, status, fee, dispatch and lifecycle fields | Unknown extensions |
| `bot_knowledge`, `program_promotion_requests` | Existing identity and status columns | Legacy unstructured data; no active writers were found for these tables |

Application instances connected to the migrated database must use the
regenerated schema map and directory route. Older builds still expect migrated
fields in JSON and must not be used for writes during rollout. No application
deployment was performed.
