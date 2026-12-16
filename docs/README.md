# StudioVerse Documentation Index

Docs for StudioVerse, a multi-tenant platform (Coaching, Training, Recruitment studios) on Next.js 16 and **Supabase**. **Code is truth**: when a doc and the code disagree, trust the code and fix the doc.

## Folders

| Folder | Contents |
|---|---|
| [`00-agent-context/`](00-agent-context/) | Working context for humans and AI agents |
| [`01-architecture/`](01-architecture/) | Architecture, white-labelling, branding |
| [`02-specifications/`](02-specifications/) | Product specification and reference data |
| [`03-product-epics/`](03-product-epics/markdown/) | Functional epics E0–E18 |
| [`04-technical-stories/`](04-technical-stories/markdown/) | Technical epics T0–T5, master stories, test cases, TODO |
| [`05-deployment/`](05-deployment/) | Runbooks and role responsibilities |
| [`06-quality-testing/`](06-quality-testing/) | Role test packs, audits, test data |
| [`08-progress-tracking/`](08-progress-tracking/) | Progress and automation status |
| [`_archive/`](_archive/pre-supabase-2026-12/) | Pre-Supabase snapshot (historical intent only) |

## Key files

### 00-agent-context

- [`CODEBASE_CONTEXT.md`](00-agent-context/CODEBASE_CONTEXT.md) — module map, DB shim, server functions, auth, gotchas, dev commands.
- [`CLAUDE_CONTEXT.md`](00-agent-context/CLAUDE_CONTEXT.md) — brief for Claude-style agents: read order, rules, open items.
- [`COPILOT_CONTEXT.md`](00-agent-context/COPILOT_CONTEXT.md) — brief for GitHub Copilot: doc priority, feature status.
- [`SEED_CONTEXT.md`](00-agent-context/SEED_CONTEXT.md) — seed functions, competency templates, tenant bootstrap.
- [`HANDOFF_DOCUMENT_COMPLETE_CONTEXT.md`](00-agent-context/HANDOFF_DOCUMENT_COMPLETE_CONTEXT.md) — migration history, operations, known gaps.

### 01-architecture

- [`ARCHITECTURE_OVERVIEW.md`](01-architecture/ARCHITECTURE_OVERVIEW.md) — platform architecture summary.
- [`StudioVerse_Technical_architecture_Master_part1.md`](01-architecture/StudioVerse_Technical_architecture_Master_part1.md) and [`part2`](01-architecture/StudioVerse_Technical_Architecture_Master_part2.md) — detailed technical architecture.
- [`WHITE_LABEL_FOUNDATION.md`](01-architecture/WHITE_LABEL_FOUNDATION.md) — white-label model.
- [`BRANDING_TOKENS.md`](01-architecture/BRANDING_TOKENS.md) — per-tenant branding tokens.

### 02–04 Product and technical scope

- [`02-specifications/StudioVerse_Executive_Product_Document_v2.md`](02-specifications/StudioVerse_Executive_Product_Document_v2.md) — executive product document.
- [`03-product-epics/markdown/`](03-product-epics/markdown/) — `E0.md` … `E18.md`, one file per functional epic.
- [`04-technical-stories/markdown/Technical_stories_Master.md`](04-technical-stories/markdown/Technical_stories_Master.md) — master technical stories; `T0.md`–`T5.md` per technical epic; `TEST_CASES.md`, `TODO.md`.

### 05-deployment

- [`WHITE_LABEL_STUDIO_LAUNCH_RUNBOOK.md`](05-deployment/WHITE_LABEL_STUDIO_LAUNCH_RUNBOOK.md) — launching a new studio.
- [`ROLE_RESPONSIBILITY_MATRIX.md`](05-deployment/ROLE_RESPONSIBILITY_MATRIX.md) — who does what per role.
- [`SUPABASE_PROD_ROLLOUT_RUNBOOK.md`](05-deployment/SUPABASE_PROD_ROLLOUT_RUNBOOK.md) — Supabase production rollout, cutover and rollback.

### 06-quality-testing

- [`markdown/ROLE_TEST_PACK_INDEX.md`](06-quality-testing/markdown/ROLE_TEST_PACK_INDEX.md) — entry to per-role packs (superadmin, company, professional, individual, public landing).
- [`markdown/SUPERADMIN_AND_LANDING_TEST_JOURNEYS.md`](06-quality-testing/markdown/SUPERADMIN_AND_LANDING_TEST_JOURNEYS.md) — end-to-end journeys.
- [`markdown/RULES_AUDIT_2026-12.md`](06-quality-testing/markdown/RULES_AUDIT_2026-12.md) — RLS / storage / API security audit (policies live in `supabase/migrations`).
- [`testdata/`](06-quality-testing/testdata/) — role sheets and seed spreadsheets.

### 08-progress-tracking

- [`AUTOMATION_PROGRESS.md`](08-progress-tracking/AUTOMATION_PROGRESS.md) — automation test progress.

## Root-level docs

[`README.md`](../README.md) setup · [`CLAUDE.md`](../CLAUDE.md) agent rules · [`AGENTS.md`](../AGENTS.md) agent guide · [`QUICK_REFERENCE.md`](../QUICK_REFERENCE.md) cheat sheet · [`ARCHITECTURE_DIAGRAMS.md`](../ARCHITECTURE_DIAGRAMS.md) diagrams · [`RESEARCH_CODEBASE_ARCHITECTURE.md`](../RESEARCH_CODEBASE_ARCHITECTURE.md) architecture analysis.

## Conventions

- Markdown only for living docs; PDFs, DOCX, HTML and XLSX are archived or kept as data inputs (`testdata/`, `02-specifications/data/`).
- Folder prefix = reading order; `07` is intentionally unused.
- Epics are `E<n>.md` (product), technical stories `T<n>.md`; use these ids in commits and tests.
- Describe the Supabase reality: Postgres/RLS, server functions, `tenantId`/`tenantName` in app code. Don't introduce Firebase terminology except for compatibility APIs.
- Never put secrets or real credentials in docs; use variable names only.
- Update the relevant doc in the same change as the code and keep this index current.
- Use the product names correctly: StudioVerse (platform), Coaching/Training/Recruitment Studio (tenants).

## Archive

`docs/_archive/pre-supabase-2026-12/` holds the pre-migration snapshot: old root docs (`root-*.md`), former `docs/` tree, PDFs/DOCX and the Firebase-era context files (including the cohort permission guide and 16 May 2026 session notes). Use it for original intent only.
