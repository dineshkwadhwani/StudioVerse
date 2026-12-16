# StudioVerse — SuperAdmin Test Pack

Primary actor: SuperAdmin

## Journeys In Scope

- `SA-01` Create Tenant And Validate Settings
- `SA-02` Validate Activation Checklist Gate
- `SA-03` Ensure Treasury Wallet Exists
- `SA-04` Create Another SuperAdmin
- `SA-05` Create Company, Coach, And Individual From SuperAdmin
- `SA-06` Check Wallet Allocation And Treasury Debit Semantics
- `SA-07` Seed Reference Data
- `SA-08` Create Assessment And Verify Publish And Promote
- `SA-09` Create Program And Verify Publish And Promote
- `SA-10` Create Event And Verify Publish And Promote
- `SA-11` Approve Wallet, Bot, Cashout, Listing, And Promotion Requests
- `SA-12` Company Coin Request Approval
- `SA-13` Competency Framework On Tenant Create/Edit
- `AUTH-07` SuperAdmin Portal Login (`/admin`, password and OTP)


See `QUALITY_PLAN.md` §4 (LGN-11..13). SuperAdmins sign in only at `/admin`; there is no self-registration.

## Regression Order

1. Portal login: `AUTH-07`
2. Tenant bootstrap: `SA-01`, `SA-02`, `SA-03`, `SA-13`
3. User and wallet governance: `SA-04`, `SA-05`, `SA-06`
4. Package and resource readiness: `SA-07`, `SA-08`, `SA-09`, `SA-10`
5. Approval operations: `SA-11`, `SA-12`

## Exit Criteria

- SuperAdmin signs in at `/admin` by password or OTP; studio modals redirect to `/admin`.
- Tenant can be created, configured, and activated correctly.
- Treasury exists and opening balance is correct.
- Invitation and wallet behaviors match the creation path.
- Competency template is chosen at create and seeded once per tenant.
- Seeded packages are visible and reusable.
- SuperAdmin publish and promote actions surface content correctly.
- Approval queues update statuses and dependent balances correctly.
