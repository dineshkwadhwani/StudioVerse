# StudioVerse — Professional Test Pack

Primary actor: Professional user

## Journeys In Scope

- `AUTH-04` Email OTP Login
- `AUTH-05` Password Login
- `AUTH-06` First Login Sets A Password / Forgot Password
- `AUTH-08` Invitation Claim And Wrong-Studio Guard
- `AUTH-02` Register As Coach
- `PRO-01` Update Profile Details
- `PRO-02` Validate Completion Percentage And Eligibility
- `PRO-03` Upload Photograph
- `CRE-03` Coach Creates Individual
- `CRE-05` Coach Creates Program And Event
- `SA-12` Company Coin Request Approval as requester flow

See `QUALITY_PLAN.md` §4 for login cases LGN-01..16 and the OTP length note (6 vs 8 digits).

## Regression Order

1. Login: `AUTH-05`, `AUTH-04`, `AUTH-06`, `AUTH-08`
2. Registration and entry: `AUTH-02`
3. Profile readiness: `PRO-01`, `PRO-02`, `PRO-03`
4. User management: `CRE-03`
5. Resource creation and monetization: `CRE-05`
6. Wallet request flow: `SA-12` requester path

## Exit Criteria

- Professional self-registration is valid and wallet-bearing; registration and login work by email OTP and by password.
- Profile completion and readiness are recalculated correctly.
- Professional can create only scoped Individuals.
- Listing and promotion requests require packages and credits as expected.
- Professional can submit company coin requests and see the resulting status updates.
