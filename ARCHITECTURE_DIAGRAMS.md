# StudioVerse Architecture Diagrams

<!-- markdownlint-disable MD013 -->

Diagrams of the current **Supabase-based** system. Text context: [`docs/01-architecture/ARCHITECTURE_OVERVIEW.md`](docs/01-architecture/ARCHITECTURE_OVERVIEW.md) and [`docs/00-agent-context/CODEBASE_CONTEXT.md`](docs/00-agent-context/CODEBASE_CONTEXT.md).

## 1. System overview

```mermaid
flowchart LR
  U[Browser] --> V[Vercel: Next.js 16]
  subgraph App[Next.js app]
    P[src/proxy.ts<br/>tenant + role routing]
    R[App Router pages<br/>src/app + src/modules]
    S[Services<br/>src/services]
    SH[DB shim<br/>src/lib/db/firestore.ts]
    API[Route handlers<br/>/api/*]
    FN[Server functions<br/>src/server/functions]
  end
  V --> P --> R --> S --> SH
  R -- httpsCallable --> API
  API --> FN
  SH -->|PostgREST + RLS| SB[(Supabase Postgres)]
  FN -->|service role / RPC| SB
  R -->|auth| SA[Supabase Auth]
  S -->|storage shim| ST[(Supabase Storage)]
  API --> RS[Resend]
  API --> RP[Razorpay]
  API --> GQ[Groq]
  CR[Vercel Cron 02:00] --> API
```

## 2. Tenant and role routing

```mermaid
flowchart TD
  A[Request] --> B{Path starts with /admin?}
  B -- yes --> C[Global superadmin portal]
  B -- no --> D[Resolve tenant: NEXT_PUBLIC_TENANT_ID / STUDIO_TYPE, else host]
  D --> E[Rewrite to /studio-id/...]
  E --> F{Route in role matrix?}
  F -- no --> G[Public / landing]
  F -- yes --> H{Role allowed?}
  H -- yes --> I[Render page]
  H -- no --> J[Redirect]
```

## 3. Authentication

```mermaid
sequenceDiagram
  participant B as Browser
  participant SA as Supabase Auth
  participant API as /api/auth/session
  participant DB as Postgres
  B->>SA: signInWithPassword (default) or OTP (6-8 digits)
  SA-->>B: session (cookies via @supabase/ssr)
  B->>API: bootstrap profile
  API->>DB: upsert users row (id = auth.users.id), rpc claim_invitation
  API-->>B: profile + role
  Note over B: a superadmin in a studio modal is signed out and sent to /admin
```

## 4. Data layer

```text
React component
   │  (no direct DB access)
   ▼
service (src/services/*.service.ts)     getDocs / setDoc / runTransaction ...
   ▼
shim (src/lib/db/firestore.ts)          camelCase ↔ snake_case, FIELD_ALIASES,
   │                                    typed columns + `data jsonb`, apply_writes RPC
   ▼
Supabase Postgres ── RLS (app.is_superadmin / is_company / is_professional)
```

## 5. Server function call

```mermaid
sequenceDiagram
  participant C as Client
  participant H as /api/fn/[name]
  participant R as functionRegistry
  participant D as Postgres
  C->>H: POST {data} + Bearer token
  H->>H: authenticate
  H->>R: lookup handler
  R->>D: queries / RPC (service role) + role checks
  R-->>H: result or FnError(code)
  H-->>C: {data} or {error:{code,message}} (mapped HTTP status)
```

Registry groups: `wallets`, `messaging` (intro message, unlock lead/message), `content` (programs/events/assessments), `admin` (seeds).

## 6. Core data model (simplified)

```mermaid
erDiagram
  TENANTS ||--o{ USERS : has
  USERS ||--o| WALLETS : owns
  WALLETS ||--o{ WALLET_TRANSACTIONS : records
  USERS ||--o{ COHORTS : creates
  COHORTS ||--o{ COHORT_MEMBERS : contains
  COHORTS ||--o{ COHORT_ASSIGNMENTS : receives
  USERS ||--o{ PROGRAMS : owns
  USERS ||--o{ EVENTS : owns
  USERS ||--o{ ASSESSMENTS : owns
  ASSESSMENTS ||--o{ ASSESSMENT_QUESTIONS : has
  ASSESSMENTS ||--o{ ASSESSMENT_ATTEMPTS : taken_in
  TENANTS ||--o| EARNING_PACKAGES : configures
  TENANTS ||--o{ COMPETENCY : frameworks
  USERS ||--o{ DEVELOPMENT_PLANS : has
  USERS ||--o{ MESSAGES : sends
  USERS ||--o{ LEAD_UNLOCKS : unlocks
```

Full table list: `supabase/migrations/20260101000001_core_tables.sql`.

## 7. Wallet and treasury

```text
Treasury wallet (id treasury::<tenantId>, auto top-up when short)
        │  credit grant / earning
        ▼
User wallet ──debit──► purchases, lead/message unlocks
        │
        └─ Postgres trigger returnDebitsToTreasury (migration 07) credits treasury back
```

## 8. Seeding and tenant bootstrap

```mermaid
flowchart LR
  SU[/admin superadmin/] --> T[Create tenant: tenants row + data jsonb]
  T --> F[Pick competency template]
  F -->|on save| SC[seedCompetencies tenantId]
  SU --> SD[Seed Data page]
  SD --> L[seedLanguages]
  SD --> X[seedTaxonomyFromXlsx]
  SD --> P[seed*Packages / seedEarningPackages]
```

## 9. Repository layout

```text
src/
  app/            routes: <studio-id>/, admin/, api/
  modules/        feature UI
  services/       data access
  hooks/          hooks
  lib/            db shim, supabase clients, auth, tenant
  server/         functions (wallets, messaging, content, admin), auth-admin, notifications
  tenants/        per-studio config + notification templates
  config/         studio config, seeds, competency templates
  proxy.ts        tenant + role routing
supabase/migrations/   schema, RLS, storage, triggers
docs/                  see docs/README.md
```
