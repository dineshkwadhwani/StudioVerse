# StudioVerse — Company Test Pack

Primary actor: Company user

## Journeys In Scope

- `AUTH-04` Email OTP Login
- `AUTH-05` Password Login
- `AUTH-06` First Login Sets A Password / Forgot Password
- `AUTH-08` Invitation Claim And Wrong-Studio Guard
- `AUTH-01` Register As Company
- `PRO-01` Update Profile Details
- `PRO-02` Validate Completion Percentage And Eligibility
- `PRO-03` Upload Photograph
- `CRE-01` Company Creates Coach
- `CRE-02` Company Creates Individual
- `CRE-04` Company Creates Program And Event
- `SA-12` Company Coin Request Approval

See `QUALITY_PLAN.md` §4 for login cases LGN-01..16 and the OTP length note (6 vs 8 digits).

## Regression Order

1. Login: `AUTH-05`, `AUTH-04`, `AUTH-06`, `AUTH-08`
2. Registration and entry: `AUTH-01`
3. Profile readiness: `PRO-01`, `PRO-02`, `PRO-03`
4. User management: `CRE-01`, `CRE-02`
5. Resource creation: `CRE-04`
6. Wallet approval flow: `SA-12`

## Exit Criteria

- Company self-registration is valid and wallet-bearing; registration and login work by email OTP and by password.
- Profile readiness status behaves correctly.
- Company can create only the allowed scoped users.
- Publish and promote requests flow into admin approvals correctly.
- Company can approve Professional coin requests within its scope.
