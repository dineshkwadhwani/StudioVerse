# StudioVerse — Menu and Navigation

Derived from code (Dec 2026). Menu source: `src/modules/activities/config/menuConfig.ts` (re-exported by `src/modules/coaching-studio/menuConfig.ts`); Super Admin: `src/modules/admin/SuperAdminPortal.tsx`; route guard: `src/proxy.ts`. The spreadsheet `data/menu.xlsx` remains alongside this file. Paths below are relative to the studio base (`/coaching-studio`, `/training-studio`, `/recruitment-studio`; or no prefix on the studio's own domain).

## Public header (landing and view-all pages)
Assessment Centre/Tools (`/tools`; label from `landingContent.displayLabels.tools`), Programs (`/programs`), Events (`/events`), Login/Register or profile dropdown.

## Authenticated menu groups
Groups: **Discover**, **My Account**, **Manage**, **Actions**. Labels: Company / Professional / Individual vary per studio.

| Group | Item | Path | Company | Professional | Individual | Condition |
|---|---|---|---|---|---|---|
| Discover | Search | `/search` | ✔ | ✔ | ✔ | `searchConfig.enabled` (group hidden otherwise) |
| My Account | Dashboard | `/dashboard` | ✔ | ✔ | ✔ | — |
| My Account | Profile | `/profile` | ✔ | ✔ | ✔ | — |
| My Account | Wallet | `/manage-wallet` | ✔ | ✔ | ✔ | — |
| My Account | References | `/manage-referrals` | ✔ | ✔ | ✔ | referrals enabled (default on) |
| Manage | Users | `/manage-users` | ✔ | ✔ | — | — |
| Manage | Resources | `/manage-resources` | ✔ | ✔ | — | — |
| Manage | Cohort | `/manage-cohorts` | ✔ | ✔ | — | — |
| Actions | Activities | `/activities` | ✔ | ✔ | — | — |
| Actions | View All Activities | `/view-all-activities` | — | — | ✔ | — |
| Actions | My activities | `/my-activities` | — | — | ✔ | — |
| Actions | Development Plan | `/development-plan` | ✔ | ✔ | ✔ | `developmentConfig.enabled` (default off) |
| Actions | Messages | `/messages` | ✔ | ✔ | ✔ | `searchConfig.enabled` |
| Actions | Promote Coach | `/promote-coach` | — | ✔ | — | Coaching route only |
| Actions | Sign Out | — | ✔ | ✔ | ✔ | — |

`/activities` is a tabbed page for Company/Professional (`?tab=assigned-activities`, `?tab=my-activities`) combining assigned and own activities.

## Pages reachable but not in the menu
`/buy-coins`, `/request-coins` (Professional), `/create-program`, `/create-event`, `/manage-programs`, `/manage-events`, `/manage-assessments` (via Manage Resources tabs), `/assign-activity`, `/assigned-activities`, `/view-profile/{id}`, `/tools`, `/programs`, `/events`, `/privacy-policy`, `/terms-of-service`, `/auth`.

## Route guard (proxy)
| Route key | Allowed roles |
|---|---|
| dashboard, manage-wallet, buy-coins, my-activities, manage-referrals | company, professional, individual, superadmin |
| manage-users, manage-cohorts, manage-programs, manage-events, manage-assessments, assigned-activities | company, professional, superadmin |
| request-coins | professional, superadmin |

Unauthenticated users are redirected to the studio `/auth`. Other pages enforce access inside the page/service. `/admin` is global.

## Super Admin portal (`/admin`)
| Group | Items |
|---|---|
| My Account | Dashboard, Update Profile, Wallet, References |
| Manage | Users, Tenants, Resources, Categories, Notifications, Earning Packages, Orders |
| Actions | Activities, Approve Requests, Logs |
| Setup | Seed Data |

Dashboard tiles: Tenant, Actions (pending approvals), Wallet, Users, Resources.

## Studio-specific differences
- Coaching: Promote Coach route and Terms of Service page exist; "Assessment Centre" label for tools.
- Training/Recruitment: same menu via config; no Promote Coach route.
