# StudioVerse — Individual Test Pack

Primary actor: Individual user

## Journeys In Scope

- `AUTH-04` Email OTP Login
- `AUTH-05` Password Login
- `AUTH-06` First Login Sets A Password / Forgot Password
- `AUTH-08` Invitation Claim And Wrong-Studio Guard
- `AUTH-03` Register As Individual
- `PRO-01` Update Profile Details
- `PRO-02` Validate Completion Percentage And Eligibility
- `PRO-03` Upload Photograph

See `QUALITY_PLAN.md` §4 for login cases LGN-01..16 and the OTP length note (6 vs 8 digits).

## Regression Order

1. Login: `AUTH-05`, `AUTH-04`, `AUTH-06`, `AUTH-08`
2. Registration and entry: `AUTH-03`
3. Profile readiness: `PRO-01`, `PRO-02`, `PRO-03`

## Exit Criteria

- Individual self-registration is valid and wallet-bearing; registration and login work by email OTP and by password.
- Profile updates persist.
- Completion percentage and assignment readiness behave correctly.
- Photograph upload persists correctly.
