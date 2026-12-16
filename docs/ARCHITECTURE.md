# LinenFlow — System Architecture

> Status: **Phase 1 (Architecture & Foundation)**. This document is the source of truth for
> architectural decisions. Sections marked _(planned)_ describe design that later phases implement.

## 1. Product context

LinenFlow is a multi-tenant B2B SaaS for commercial laundries (initial market: Zanzibar, Tanzania)
that serve hotels, resorts, villas, hospitals, restaurants, spas and other hospitality businesses.
Its core differentiator is **end-to-end linen accountability**: every piece of linen that leaves a
hotel is counted, tracked through production and reconciled on return, with digital proof at each
hand-off. That directly addresses the main commercial pain points: linen loss, billing disputes and
unknown cost per kilogram.

### Primary actors

| Actor                   | Where they work                         | What they need                                   |
| ----------------------- | --------------------------------------- | ------------------------------------------------ |
| Platform Super Admin    | `/platform` console                     | Onboard tenants, subscriptions, platform health  |
| Business Owner          | Back office (desktop)                   | Profitability, cash, configuration, everything   |
| Branch Manager          | Back office                             | Branch operations, staff, customers              |
| Receptionist            | Front desk (desktop/tablet)             | Create orders, schedule collections, receipts    |
| Production Supervisor   | Production floor (tablet)               | Batches, machines, queues, bottlenecks           |
| Laundry Operator        | Production floor (Android phone)        | Scan, update status, record counts               |
| Quality Control Officer | QC station (tablet)                     | Inspections, rewash, photo evidence              |
| Delivery Driver         | On the road (low-end Android, flaky 3G) | Today's route, proof of collection/delivery      |
| Accountant              | Back office                             | Invoices, payments, statements, expenses         |
| B2B Customer            | Customer portal                         | Request pickups, track linen, invoices, disputes |

## 2. Architectural decisions

| #     | Decision                                                                                                                                                | Rationale                                                                                                                                                          |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AD-1  | **Modular monolith** (one API service, one SPA) in a pnpm monorepo                                                                                      | Small team, one deployable, clear module boundaries. Modules can be extracted later if load requires it.                                                           |
| AD-2  | **Shared-database, shared-schema multi-tenancy** with a `tenantId` column on every tenant-owned row                                                     | Cheapest to operate on one PostgreSQL database, simple backups/migrations. Isolation is enforced in the backend at two layers (see §4).                            |
| AD-3  | **PostgreSQL 16 + Prisma 6** (replaced MySQL 8 in December 2026)                                                                                        | Prisma gives type-safe queries, migrations and transaction APIs. Money uses `DECIMAL(14,2)`; quantities use `DECIMAL(12,3)` (kg) or `INT` (pieces).                |
| AD-4  | **Express 5 + Zod 4 + zod-to-openapi**                                                                                                                  | Express 5 forwards async errors natively. Zod schemas are the single source for runtime validation _and_ the OpenAPI document, so docs cannot drift from behavior. |
| AD-5  | **Short-lived JWT access tokens (15 min) in memory + opaque refresh tokens (30 days) in an HttpOnly cookie**, rotated on every use with reuse detection | Access tokens never touch `localStorage` (XSS-resistant). A stolen refresh token that is replayed revokes the whole token family.                                  |
| AD-6  | **Permission-based RBAC** (`resource.action` keys) with per-tenant, editable roles                                                                      | Owners can tailor roles; code only checks permissions, never role names.                                                                                           |
| AD-7  | **Separate realm for platform administrators** (`PlatformUser` table, separate token audience)                                                          | A tenant credential can never escalate to platform scope by flipping a flag.                                                                                       |
| AD-8  | **Socket.IO rooms per tenant (and per branch / customer)** with JWT handshake                                                                           | Real-time Kanban/production boards without leaking events across tenants.                                                                                          |
| AD-9  | **Adapter pattern for every external integration** (email, SMS, WhatsApp, payment providers, file storage)                                              | Integrations stay disabled until configured; providers are replaceable. No simulated successes.                                                                    |
| AD-10 | **Append-only financial & inventory ledgers**                                                                                                           | Finalized invoices are immutable; corrections are credit notes / reversing stock movements. Historical accuracy is preserved.                                      |
| AD-11 | **Idempotency keys** on mutating operational and financial endpoints _(implemented)_                                                                    | Safe retries from flaky mobile connections and offline sync queues.                                                                                                |
| AD-12 | **Offline capture via an IndexedDB outbox** for selected driver/operator actions _(implemented)_                                                        | Never silently discards unsynced data; conflicts are surfaced to the user.                                                                                         |

## 3. System context

```mermaid
flowchart LR
  subgraph Clients
    BO[Back-office SPA<br/>React + Vite]
    DRV[Driver / Operator views<br/>mobile-first SPA routes]
    PORTAL[B2B Customer Portal]
    PLAT[Platform Admin Console]
  end
  subgraph Server["LinenFlow API (Node 22, Express 5)"]
    REST[REST /api/v1]
    WS[Socket.IO]
    JOBS[Scheduled jobs<br/>reminders, recurring collections,<br/>recurring invoices]
  end
  DB[(PostgreSQL 16)]
  FS[(File storage<br/>local disk → S3-compatible)]
  SMTP[[SMTP]]
  SMS[[SMS / WhatsApp Business API]]
  PAY[[Mobile money adapters<br/>M-Pesa · Airtel Money · Mixx by Yas]]
  BO & DRV & PORTAL & PLAT --> REST
  BO & DRV & PORTAL --> WS
  REST --> DB
  JOBS --> DB
  REST --> FS
  REST -. adapter, disabled until configured .-> SMTP
  REST -. adapter, disabled until configured .-> SMS
  REST -. adapter, disabled until configured .-> PAY
```

## 4. Multi-tenancy & security model

### 4.1 Request pipeline

```
request
  → helmet / CORS allow-list / body size limit
  → requestId + structured access log (pino, secrets redacted)
  → rate limiter (global + stricter on /auth)
  → authenticate        verifies access JWT (aud, iss, exp, alg pinned to HS256)
  → loadPrincipal        re-reads user + tenant status (deactivated users/tenants are rejected immediately)
  → authorize(perm)      permission check against role permissions (cached per request)
  → validate(zod)        params, query, body
  → controller           thin: maps HTTP ⇄ service
  → service              business rules, transactions, audit log
  → tenantDb(tenantId)   Prisma client extension that injects tenantId into every query
```

### 4.2 Tenant isolation (defense in depth)

1. **Tenant identity comes only from the verified token**, never from the URL, query or body.
2. **Scoped Prisma client** (`tenantDb(tenantId)`): a Prisma client extension that, for every
   tenant-owned model, adds `tenantId` to `where` clauses of reads/updates/deletes and sets it on
   creates. A developer who forgets a filter still cannot read another tenant's rows.
3. **Composite uniqueness** (`@@unique([tenantId, code])`, etc.) so identifiers are per tenant.
4. **Foreign keys validated within tenant**: when a request references another record (e.g. a
   `roleId` or `branchId`), services load it through the scoped client, so a foreign id from
   another tenant resolves to "not found" (404, not 403, to avoid confirming existence).
5. **Socket.IO rooms** are joined server-side from the verified token (`tenant:{id}`).
6. **Automated tests** attempt cross-tenant reads, writes, deletes and id-guessing on every module.

### 4.3 Authentication

- Passwords: Argon2id (`@node-rs/argon2`), password policy ≥ 10 chars with letters and digits.
- Login is scoped to a workspace (`tenant slug + email + password`). Emails are unique per tenant.
- Account lockout: 5 consecutive failures → locked for 15 minutes (configurable). Responses do not
  reveal whether an account exists.
- Access token: JWT HS256, 15 min, claims `sub`, `tid`, `sid` (session/family id), `aud=tenant`.
- Refresh token: 256-bit random opaque value, stored as SHA-256 hash, rotated on each use. Reuse of
  a rotated token revokes the entire family and is audited.
- Cookie: `lf_rt`, `HttpOnly`, `Secure` (prod), `SameSite=Strict`, path `/api/v1/auth`.
- CSRF: cookie-authenticated endpoints (`/auth/refresh`, `/auth/logout`) require a double-submit
  token (`lf_csrf` cookie echoed in `X-CSRF-Token`). All other endpoints use bearer tokens and
  are not CSRF-exposed.
- Optional TOTP 2FA (RFC 6238); secret encrypted at rest with AES-256-GCM. Login with 2FA returns
  a short-lived challenge token that must be exchanged with a valid code.
- Password reset: single-use, 30-minute token, stored hashed; all sessions revoked on reset.

### 4.4 Authorization

Permissions are `resource.action` strings, e.g. `orders.view`, `orders.create`, `invoices.approve`.
Actions: `view`, `create`, `edit`, `approve`, `export`, `delete` (plus a few resource-specific ones).
The catalog lives in `packages/shared/src/permissions.ts` and is shared by API and UI. The UI uses
it only to hide controls; **every check is enforced in the API**.

Each tenant receives editable copies of the default roles on creation. `Business Owner` is a
protected system role that always holds every permission and cannot be deleted or reduced, so an
owner can never lock themselves out. Users can additionally be restricted to specific branches.

### 4.5 Audit logging

Sensitive actions (auth events, user/role/permission changes, settings, financial approvals,
reconciliation adjustments, deletions, platform-admin actions) write an `AuditLog` row in the same
transaction as the change, with actor, IP, user agent, request id and a redacted before/after diff.

Actions and record types come from one catalogue, `AUDIT_ACTIONS` and `AUDIT_ENTITY_TYPES` in
`packages/shared/src/audit-actions.ts`. The audit helpers only accept those values, so a new action
fails the typecheck until it is added there. `apps/web/src/features/audit/audit-labels.test.ts` then
requires an English and a Kiswahili label for it and a filter group on the audit log page. Actions
taken by LinenFlow operators in a workspace (`platform.tenant.viewed`, `platform.subscription.*`,
…) appear in that workspace's audit log with the actor "LinenFlow support".

### 4.6 Plans, features and subscription access

A workspace's **current subscription** is its newest `Subscription` row; older rows are history.
`loadEntitlements` / `computeEntitlements` (`apps/api/src/lib/entitlements.ts`) derive from it and
the tenant row:

- **Features**: the plan's `features` JSON for the five keys in `TENANT_FEATURES`
  (`customerPortal`, `advancedReports`, `smsMessages`, `whatsappMessages`,
  `mobileMoneyPayments`; unknown keys are ignored), then a `TenantFeatureOverride` row per
  feature, if an operator set one, wins (`featureSet`).
- **Limits**: `Tenant.maxUsersOverride` / `maxBranchesOverride`, else the plan's `maxUsers` /
  `maxBranches`. `assertWithinLimit` (`lib/plan-limits.ts`) answers **402 PLAN_LIMIT_REACHED**
  when adding a user (staff or portal account; disabled and deleted users do not count) or a
  branch would exceed it, and also when the workspace has no subscription.
- **Access**: `subscriptionAccess` in `packages/shared/src/platform.ts`:

  | Status                                     | Rule                                                                  | Access     |
  | ------------------------------------------ | --------------------------------------------------------------------- | ---------- |
  | `TRIALING`                                 | `trialEndsAt` empty or in the future                                  | `trial`    |
  | `TRIALING`                                 | `trialEndsAt` passed                                                  | `inactive` |
  | `ACTIVE`                                   | `currentPeriodEnd` empty or in the future                             | `active`   |
  | `PAST_DUE`                                 | `currentPeriodEnd` empty or in the future                             | `grace`    |
  | `ACTIVE` / `PAST_DUE`                      | `currentPeriodEnd` passed less than `SUBSCRIPTION_GRACE_DAYS` (7) ago | `grace`    |
  | `ACTIVE` / `PAST_DUE`                      | `currentPeriodEnd` passed 7 days ago or more                          | `inactive` |
  | `CANCELLED`, `EXPIRED`, or no subscription | —                                                                     | `inactive` |

`authenticate` (`middleware/authenticate.ts`) recomputes entitlements on every request, so a plan
change, override or lapse applies to existing sessions immediately, and puts `features` and
`subscriptionAccess` on `req.auth`. The workspace `ApiRouter` then enforces, in this order after
audience and permissions:

1. **Features**: a route with `feature: '<key>'` answers **402 FEATURE_NOT_IN_PLAN** when the
   workspace lacks it. Current uses: the costing reports (`/costing/*`, `advancedReports`), portal
   account management on a customer (`/customers/:id/portal-users`, `customerPortal`) and
   mobile-money payment requests (`mobileMoneyPayments`). SMS and WhatsApp sending check
   `smsMessages` / `whatsappMessages` in the messaging service.
2. **Read-only mode**: while access is `inactive`, every non-GET route answers
   **402 SUBSCRIPTION_INACTIVE** unless it sets `allowWhenInactive`. Writable while inactive:
   the public auth routes (sign-up, sign-in, 2FA, refresh, sign-out, password reset), the
   signed-in user's own account (`PATCH /auth/me`, password change, revoking own sessions, 2FA
   setup/enable/disable), marking notifications read, and the Support area (`/support/*`). All GET routes keep working,
   so people can still read and export data and open the Billing page.

**Customer portal.** Portal (CUSTOMER-audience) accounts need `customerPortal`: sign-in, 2FA and
refresh answer **403 PORTAL_NOT_AVAILABLE** without it (`assertAudienceAllowed` in
`auth.service.ts`), and so does every request made with an existing portal token
(`authenticate`). Staff are not affected.

**Sessions and Billing.** `/auth/me`, sign-in and refresh return `tenant.subscription` (plan,
status, trial end, period end, `access`) and `tenant.features`. `GET /tenant/billing`
(`settings.view`, staff only) adds effective limits and usage, the workspace's own
`SubscriptionPayment` history (voided payments listed as voided with their reason; never the
operator who recorded them or internal notes) and the public active plans for comparison. There
is no self-service checkout: LinenFlow operators record payments and change plans in the platform
console; the Billing tab links to `/support?new=billing`.

**Web app.** The UI only avoids dead ends; the API is the control. `useFeature(feature)` and
`useSubscriptionAccess()` (`apps/web/src/features/auth/use-subscription.ts`) read the session.
The back-office shell shows a banner (`components/layout/subscription-banner.tsx`): trial ending
within 7 days (info, dismissible for the browser session), grace (warning, with the read-only
date) and inactive (destructive); it links to Billing for staff with `settings.view` and tells
everyone else to ask their administrator. The portal layout never shows it. Costing report tabs
and the batch "View costs" link are hidden without `advancedReports` (a direct link shows an
"included in higher plans" panel), and a customer's Portal tab shows that panel without
`customerPortal`. Primary create buttons on the customers, orders, users and branches pages are
disabled while read-only (`components/common/write-action.tsx`). Plan and subscription errors are
translated (`errors.<CODE>`), error toasts offer "Open Billing", and the auth context re-reads
`/auth/me` after such an error and on window focus (at most once a minute), so a plan change shows
without signing out. A portal session that gets PORTAL_NOT_AVAILABLE is signed out and the sign-in
page says why.

Tests: `entitlements.test.ts` (features, overrides, limits, read-only and grace rules),
`billing.test.ts` (Billing view: permissions, portal accounts, operator tokens, cross-tenant
payment history, voided payments, availability while inactive) and the web unit tests
`features/auth/subscription.test.ts` and `use-subscription.test.tsx`.

### 4.7 Platform console (LinenFlow operators)

The console is where LinenFlow's own staff ("operators", `PlatformUser`) run the SaaS. It is a
separate realm (AD-7): its own API prefix **`/api/platform/v1`**, its own token audience, refresh
cookie (`lf_prt`) and CSRF cookie (`lf_pcsrf`), and its own web subtree **`/platform/*`**
(`apps/web/src/features/platform`, loaded lazily, with its own API client `lib/platform-api.ts`,
auth context and query cache). A workspace token is refused on every platform route (401) and an
operator token on every workspace route; `platform-admin.test.ts` checks both on every route.

Routes are declared with `PlatformRouter` (`lib/platform-router.ts`): every route names the
permissions it needs and the router checks them before validation. Roles are fixed
(`PLATFORM_ROLE_PERMISSIONS` in `packages/shared/src/platform.ts`):

| Permission             | Super admin | Support | Billing | Grants                                                                                                                         |
| ---------------------- | :---------: | :-----: | :-----: | ------------------------------------------------------------------------------------------------------------------------------ |
| `tenants.view`         |      ✓      |    ✓    |    ✓    | Workspace list and detail, usage analytics                                                                                     |
| `tenants.manage`       |      ✓      |    ✓    |         | Onboard on a trial, suspend / reactivate, limits, feature overrides, owner link                                                |
| `subscriptions.view`   |      ✓      |    ✓    |    ✓    | Subscriptions, payments, plan list                                                                                             |
| `subscriptions.manage` |      ✓      |         |    ✓    | Change plan, extend trial, record / void payments, cancel; with `tenants.manage`: onboard on a paid period, cancel a workspace |
| `plans.manage`         |      ✓      |         |         | Create, edit, delete plans                                                                                                     |
| `revenue.view`         |      ✓      |         |    ✓    | Revenue report and CSV export                                                                                                  |
| `support.view`         |      ✓      |    ✓    |    ✓    | Support requests of every workspace                                                                                            |
| `support.reply`        |      ✓      |    ✓    |         | Reply, internal notes, status / priority / assignee                                                                            |
| `flags.manage`         |      ✓      |         |         | Change platform flags                                                                                                          |
| `health.view`          |      ✓      |    ✓    |         | System health, read platform flags                                                                                             |
| `audit.view`           |      ✓      |    ✓    |    ✓    | Platform audit log, a workspace's audit log                                                                                    |
| `operators.manage`     |      ✓      |         |         | Create operators, change roles, disable / enable, reset 2FA, unlock                                                            |

Endpoints (all under `/api/platform/v1`; permissions are all required):

| Endpoint                                                                                                                                   | Permission                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| `GET /tenants`, `GET /tenants/:id`, `GET /analytics`, `GET /analytics/tenants`                                                             | `tenants.view`                                              |
| `POST /tenants`, `POST /tenants/:id/{owner-link,suspend,reactivate}`                                                                       | `tenants.manage` (a paid start also `subscriptions.manage`) |
| `POST /tenants/:id/cancel`                                                                                                                 | `tenants.manage` + `subscriptions.manage`                   |
| `PUT /tenants/:id/limits`, `PUT /tenants/:id/features/:feature`                                                                            | `tenants.manage`                                            |
| `GET /tenants/:id/audit`                                                                                                                   | `tenants.view` + `audit.view`                               |
| `GET /subscriptions/:tenantId`, `GET /plans`                                                                                               | `subscriptions.view`                                        |
| `POST /subscriptions/:tenantId/{plan,extend-trial,payments,payments/:paymentId/void,cancel}`                                               | `subscriptions.manage`                                      |
| `POST /plans`, `PATCH /plans/:id`, `DELETE /plans/:id`                                                                                     | `plans.manage`                                              |
| `GET /revenue`, `GET /revenue/export`                                                                                                      | `revenue.view`                                              |
| `GET /support`, `GET /support/assignees`, `GET /support/:id`                                                                               | `support.view`                                              |
| `POST /support/:id/messages`, `PATCH /support/:id`                                                                                         | `support.reply`                                             |
| `GET /flags`, `GET /health`                                                                                                                | `health.view`                                               |
| `PUT /flags/:key`                                                                                                                          | `flags.manage`                                              |
| `GET /audit`, `GET /audit/operators`                                                                                                       | `audit.view`                                                |
| `GET/POST /operators`, `PATCH /operators/:id/role`, `POST /operators/:id/{disable,enable,reset-2fa,unlock}` (each change takes a `reason`) | `operators.manage`                                          |

**Audit, including privileged reads.** Every change writes an `AuditLog` row with
`actorType = PLATFORM_USER` (`operatorAudit` in `modules/platform/common.ts`) in the same
transaction, with the workspace as `tenantId` when it concerns one, so the change also appears in
that workspace's own audit trail. Reads that expose a workspace's data are recorded too: opening a
workspace (`platform.tenant.viewed`), reading its audit log (`platform.tenant.audit_viewed`) and
exporting revenue CSV (`platform.revenue.exported`), reading a workspace's subscription and payments
(`platform.subscription.viewed`) and opening a support request (`platform.support.viewed`).
Aggregate reads are recorded as well: platform totals (`platform.analytics.viewed`), usage per
workspace (`platform.usage.viewed`) and revenue (`platform.revenue.viewed`), each with its query.
`auditAggregateRead` skips a read when the same operator made the same read (same query) in the
last 10 minutes, so a page refetching on focus does not flood the log; a different query or a
later read is recorded. Privileged changes to a workspace (status, limits, features, cancel
subscription, void payment) and every change to an operator require a reason, stored in the
entry. The
console shows the platform log (`GET /audit`: platform-wide entries and everything done by
operators) and each workspace's log.

**Subscriptions.** Payments are never edited or deleted: voiding keeps the row with who, when and
why, and the period is recomputed from the latest non-voided payment. Every change is conditional
on `Subscription.version` (409 `SUBSCRIPTION_VERSION_CONFLICT`). After any change to a workspace's
plan, subscription, payments, limits or features the API emits `tenant:changed` to that workspace,
so open apps reload `/auth/me`. The hourly job `subscription-lifecycle` (`jobs/subscription-lifecycle.ts`)
moves `ACTIVE` subscriptions past their period end to `PAST_DUE`, `PAST_DUE` ones past the 7-day
grace and ended trials to `EXPIRED` (version-conditional, audited as `SYSTEM`), notifies the
workspace's settings editors once per event (trial ending within 3 days, past due, expired; deduplicated
through `ReminderLog`) and purges old `JobRun` rows daily.

**Onboarding.** `POST /tenants` provisions the workspace, owner, main branch and subscription in
one transaction. The owner's password is random and never shown; the owner gets a 72-hour
password-set link by email, or, when SMTP is not configured, the link is returned once to the
operator (it is not stored in readable form).

**Support.** Workspaces open requests at `/api/v1/support` (any staff user; settings editors see
all of the workspace's requests, others their own; allowed while the subscription is inactive).
Operators answer in the console; internal notes and operator names never reach the workspace.

Tests: `platform-tenants.test.ts`, `platform-billing.test.ts`, `platform-support.test.ts`,
`platform-admin.test.ts` (role matrix on every route, cross-realm tokens, flags, health, audit,
operators, last-super-admin guard), the web unit tests in `features/platform` and
`features/support`, and the e2e spec `apps/web/e2e/platform-console.spec.ts`.

## 5. Entity–relationship design

Conventions:

- Primary keys are `CHAR(25)` CUIDs (`@default(cuid())`): non-enumerable, safe in URLs.
- Every tenant-owned table has `tenantId` (FK → `Tenant`, indexed, first column of composite indexes).
- `createdAt` / `updatedAt` on all mutable tables; soft-delete (`deletedAt`) only for master data
  that is referenced by history (customers, items, users). Financial rows are never deleted.
- Money: `DECIMAL(14,2)` + explicit `currency` (`TZS` | `USD`); FX rate stored on the document.
- Human-readable numbers (`ORD-2026-000123`, `INV-…`) come from a per-tenant `NumberSequence`
  table incremented inside the creating transaction (no gaps under concurrency, no collisions).

### 5.1 Identity, tenancy & platform (Phase 1 — implemented)

```mermaid
erDiagram
  Tenant ||--o{ Branch : has
  Tenant ||--o{ User : employs
  Tenant ||--o{ Role : defines
  Tenant ||--|| TenantSettings : configures
  Tenant ||--o{ Subscription : "billed by"
  SubscriptionPlan ||--o{ Subscription : "priced by"
  Role ||--o{ RolePermission : grants
  Permission ||--o{ RolePermission : "granted in"
  Role ||--o{ User : "assigned to"
  User ||--o{ UserBranch : "restricted to"
  Branch ||--o{ UserBranch : ""
  User ||--o{ RefreshToken : "sessions"
  User ||--o{ PasswordResetToken : ""
  Tenant ||--o{ AuditLog : records
  User ||--o{ AuditLog : "acts in"
  PlatformUser ||--o{ AuditLog : "acts in"
  Tenant ||--o{ Notification : ""
  User ||--o{ Notification : receives
  Tenant ||--o{ Attachment : stores
  Tenant ||--o{ NumberSequence : numbers

  Tenant {
    string id PK
    string slug UK
    string name
    string legalName
    string tin "TRA taxpayer id"
    string vrn "VAT reg. no"
    enum status "TRIAL|ACTIVE|SUSPENDED|CANCELLED"
    string logoAttachmentId FK
  }
  TenantSettings {
    string tenantId PK
    string defaultCurrency "TZS"
    string timezone "Africa/Dar_es_Salaam"
    string locale "en|sw"
    string dateFormat
    json taxConfig
  }
  Branch {
    string id PK
    string tenantId FK
    string code "unique per tenant"
    string name
    bool isActive
  }
  User {
    string id PK
    string tenantId FK
    string email "unique per tenant"
    string passwordHash
    string roleId FK
    string customerId FK "portal users (Phase 4)"
    enum status "ACTIVE|INVITED|DISABLED"
    int failedLoginCount
    datetime lockedUntil
    string twoFactorSecretEnc
  }
  Role {
    string id PK
    string tenantId FK
    string key "unique per tenant"
    bool isSystem
    bool isProtected
  }
  Permission {
    string key PK "orders.view"
    string resource
    string action
  }
  RefreshToken {
    string id PK
    string userId FK
    string familyId
    string tokenHash UK
    datetime expiresAt
    datetime revokedAt
    string replacedById
  }
  AuditLog {
    bigint id PK
    string tenantId FK
    string actorUserId FK
    string actorPlatformUserId FK
    string action
    string entityType
    string entityId
    json changes
    string ip
    string requestId
  }
  SubscriptionPlan {
    string id PK
    string code UK
    decimal monthlyPrice
    int maxBranches
    int maxUsers
    json features
  }
  Subscription {
    string id PK
    string tenantId FK
    string planId FK
    enum status "TRIALING|ACTIVE|PAST_DUE|CANCELLED"
    datetime trialEndsAt
    datetime currentPeriodEnd
  }
```

### 5.2 Customers, contracts & pricing _(Phase 2 — implemented)_

Every table below carries `tenantId`; required references use composite foreign keys
`(tenantId, xId)` so a row can never point at another tenant's row. Optional references use plain
foreign keys (Prisma cannot express optional composite relations) and the services check the target
through the tenant-scoped client before writing.

```mermaid
erDiagram
  Customer ||--o{ CustomerLocation : "has sites"
  Customer ||--o{ CustomerContact : ""
  Customer ||--o{ Contract : "signs"
  Customer ||--o{ PriceList : "customer-specific"
  Contract }o--o| PriceList : "negotiated rates"
  PriceList ||--o{ PriceListItem : ""
  Service ||--o{ PriceListItem : ""
  LinenCategory ||--o{ PriceListItem : ""
  Customer {
    string id PK
    string tenantId FK
    string code UK "unique per tenant"
    string name
    enum type "HOTEL|VILLA|HOSPITAL|RESTAURANT|SPA|TOUR_OPERATOR|OTHER"
    string tin
    string vrn
    string currency
    int paymentTermsDays
    decimal creditLimit
    bool isActive
  }
  Contract {
    string id PK
    string customerId FK
    string reference UK
    enum status "DRAFT|ACTIVE|EXPIRED|TERMINATED"
    date startDate
    date endDate
    int turnaroundHours "SLA"
    decimal maxLossRatePct "SLA"
    decimal minimumMonthlyValue
    string priceListId FK
  }
  PriceList {
    string id PK
    string currency
    string customerId FK "null = general list"
    bool isDefault "one per currency"
    date validFrom
    date validTo
  }
  PriceListItem {
    string id PK
    string priceListId FK
    string serviceId FK
    string linenCategoryId FK
    enum unit "PIECE|KG"
    decimal unitPrice
    decimal expressSurchargePct
  }
```

The SLA terms planned as a separate `ServiceAgreement` are fields of `Contract`. **Price
resolution** for an order: the price list of the customer's active contract, else the customer's
own active list, else the default list in the customer's currency. Prices are copied onto the
order items, so later price changes never alter existing orders or invoices. Recurring collection
schedules are not implemented yet.

### 5.3 Orders and linen tracking _(Phase 2 — implemented)_

```mermaid
erDiagram
  Customer ||--o{ LaundryOrder : places
  CustomerLocation ||--o{ LaundryOrder : "collected from"
  LaundryOrder ||--o{ OrderItem : contains
  LinenCategory ||--o{ OrderItem : ""
  Service ||--o{ OrderItem : ""
  LaundryOrder ||--o{ OrderStatusHistory : "lifecycle"
  OrderItem ||--o{ LinenCountEvent : "count checkpoints"
  LaundryOrder ||--o{ Discrepancy : "reconciliation"
  LaundryOrder {
    string id PK
    string branchId FK
    string orderNumber "ORD-YYYY-000001, gap-free per tenant"
    string customerId FK
    string priceListId FK
    enum status "17 workflow and exception states"
    enum statusBeforeHold
    enum priority "NORMAL|HIGH|URGENT"
    bool isExpress
    datetime dueAt
    decimal subtotal
    string invoiceId FK
    int version "optimistic locking"
  }
  OrderItem {
    string id PK
    string serviceId FK
    string linenCategoryId FK
    enum unit "PIECE|KG"
    decimal unitPrice "copied from the price list"
    decimal expressSurchargePct
    int qtyExpected
    int qtyCollected
    int qtyReceived
    int qtyDelivered
    decimal weightKg
    decimal lineTotal
  }
  LinenCountEvent {
    bigint id PK
    string orderItemId FK
    enum checkpoint "COLLECTED|RECEIVED|DELIVERED"
    int quantity
    int previousQuantity "set on corrections"
    string actorUserId FK
  }
  Discrepancy {
    string id PK
    string orderItemId FK
    enum type "SHORTAGE|EXCESS|DAMAGED|STAINED|LOST"
    int quantity
    bool isAutomatic "raised by a count mismatch"
    enum status "OPEN|RESOLVED|WRITTEN_OFF"
  }
```

**Order workflow** (validated server-side by `ORDER_TRANSITIONS` in `packages/shared/src/orders.ts`;
the web app offers only the allowed moves):

```mermaid
stateDiagram-v2
  [*] --> SCHEDULED_COLLECTION
  [*] --> RECEIVED : drop-off
  SCHEDULED_COLLECTION --> COLLECTED --> RECEIVED --> COUNTED_SORTED --> WASHING --> DRYING
  DRYING --> IRONING --> QUALITY_CONTROL
  DRYING --> QUALITY_CONTROL
  QUALITY_CONTROL --> REWASH_REQUIRED --> WASHING
  QUALITY_CONTROL --> PACKING --> READY_FOR_DELIVERY
  READY_FOR_DELIVERY --> OUT_FOR_DELIVERY
  READY_FOR_DELIVERY --> DELIVERED : counter pick-up
  OUT_FOR_DELIVERY --> DELIVERED
  OUT_FOR_DELIVERY --> PARTIALLY_DELIVERED --> OUT_FOR_DELIVERY
  OUT_FOR_DELIVERY --> READY_FOR_DELIVERY : failed delivery
  DELIVERED --> COMPLETED : invoiced (or orders.approve)
  note right of SCHEDULED_COLLECTION
    ON_HOLD from any active state, resumes to the previous state.
    CANCELLED freely up to COUNTED_SORTED; later needs orders.approve.
  end note
```

- Moving to COLLECTED, RECEIVED, PARTIALLY_DELIVERED or DELIVERED requires a count for every item.
  Received vs collected and (on final delivery) delivered vs received mismatches raise automatic
  SHORTAGE/EXCESS discrepancies and notify holders of `linen_tracking.approve`. Staff can report
  DAMAGED/STAINED/LOST items; corrections of a count (`linen_tracking.approve`) recompute the
  automatic discrepancy and keep the previous value in the event log.
- Billable quantity is the received count (else collected, else expected) for per-piece items and
  the recorded weight for per-kg items, which must be weighed before invoicing.
- Every change bumps `version`, including count corrections; a stale version returns 409
  `ORDER_VERSION_CONFLICT`, so two people changing the same order never overwrite each other.
- The order list filters by due day in the workspace time zone (`dueOn`) and can exclude orders
  already on an open run (`notOnRun`), which the run planner uses to offer only unplanned orders.

### 5.4 Logistics and finance _(Phase 2 — implemented)_

```mermaid
erDiagram
  DeliveryRun ||--o{ DeliveryStop : ""
  DeliveryRun }o--o| Vehicle : ""
  DeliveryRun }o--|| User : "driver"
  DeliveryStop }o--|| LaundryOrder : ""
  Customer ||--o{ Invoice : ""
  Invoice ||--o{ InvoiceLine : ""
  LaundryOrder }o--o| Invoice : "billed on"
  Invoice ||--o{ PaymentAllocation : ""
  Invoice ||--o{ CreditNote : ""
  CreditNote ||--o{ CreditNoteLine : ""
  Payment ||--o{ PaymentAllocation : ""
  Customer ||--o{ Quotation : ""
  Quotation ||--o{ QuotationLine : ""
  Quotation }o--o| PriceList : "converted into"
  Quotation }o--o| Quotation : "copied from"
  Customer ||--o{ RecurringInvoice : ""
  RecurringInvoice ||--o{ RecurringInvoiceLine : "fixed charges"
  RecurringInvoice ||--o{ RecurringInvoiceRun : "one per period"
  RecurringInvoiceRun |o--o| Invoice : "made"
  DeliveryRun {
    string id PK
    string runNumber "RUN-YYYY-000001"
    string branchId FK
    date scheduledDate
    string driverId FK
    enum status "PLANNED|IN_PROGRESS|COMPLETED|CANCELLED"
  }
  DeliveryStop {
    string id PK
    enum type "COLLECTION|DELIVERY"
    int sequence
    enum status "PENDING|COMPLETED|FAILED"
    string recipientName
    string failureReason
  }
  Invoice {
    string id PK
    string invoiceNumber "INV-YYYY-000001, assigned on issue"
    enum status "DRAFT|ISSUED|PARTIALLY_PAID|PAID|CREDITED|VOID"
    string currency
    date issueDate
    date dueDate "issueDate + payment terms"
    decimal subtotal
    decimal vatRatePct
    decimal taxTotal
    decimal total
    decimal amountPaid
    decimal amountCredited "issued credit notes"
    string billingName "snapshot at issue"
  }
  CreditNote {
    string id PK
    string creditNoteNumber "CN-YYYY-000001"
    enum status "ISSUED|VOID"
    date issueDate
    string reason
    decimal subtotal
    decimal vatRatePct "the invoice's rate"
    decimal taxTotal
    decimal total
  }
  Quotation {
    string id PK
    string quotationNumber "QUO-YYYY-000001, assigned on send"
    enum status "DRAFT|SENT|ACCEPTED|DECLINED|CANCELLED"
    string title
    string currency
    date issueDate
    date validUntil "expired = SENT and past this date (derived)"
    decimal subtotal
    decimal vatRatePct
    decimal taxTotal
    decimal total
    enum responseChannel "STAFF|PORTAL"
    datetime convertedAt
  }
  QuotationLine {
    string serviceId FK "optional, with linenCategoryId"
    string linenCategoryId FK
    string description
    decimal quantity
    enum unit "PIECE|KG"
    decimal unitPrice
    decimal amount
  }
  RecurringInvoice {
    string branchId FK
    enum frequency "WEEKLY|MONTHLY|QUARTERLY"
    enum status "ACTIVE|PAUSED|ENDED"
    date startDate
    date endDate "optional"
    int periodIndex "next period to bill"
    date nextRunDate "null once ended"
    string actingUserId FK "invoices are made as this user"
  }
  RecurringInvoiceRun {
    date periodStart UK "per schedule"
    date periodEnd
    enum status "CREATED|ISSUED|SKIPPED|FAILED"
    string invoiceId FK "unique"
  }
  Payment {
    string id PK
    string receiptNumber "RCT-YYYY-000001"
    decimal amount
    enum method "CASH|BANK_TRANSFER|MOBILE_MONEY|CHEQUE|CARD"
    string reference
    enum status "RECORDED|VOID"
    string idempotencyKey UK "per tenant"
  }
```

- Drivers (`logistics.view_assigned`) see and operate only their own runs; a driver can only be
  assigned to runs of a branch they work at. Starting a run moves its delivery orders to
  OUT_FOR_DELIVERY; completing a stop records the counts; a failed delivery returns the order to
  READY_FOR_DELIVERY; the run completes when no stop is pending.
- Invoices are drafted from delivered orders of one customer, branch and currency. Issuing
  assigns the number, snapshots the billing details and completes the orders; voiding is only
  possible without payments and releases the orders so they can be invoiced again.
- **Payments are records of money received outside LinenFlow.** No payment provider is
  integrated. Allocations lock the invoice rows (`SELECT … FOR UPDATE`), cannot exceed an
  invoice's balance, and leave the remainder as unapplied credit. A retried submission with the
  same idempotency key returns the payment already recorded. Voiding a payment reverses its
  allocations.
- **Mobile-money payment requests (Phase 5)** ask a customer to pay an issued invoice from a
  wallet through a replaceable provider adapter, and record the payment through the same finance
  code only when the provider confirms it (`PaymentRequest`, `PaymentProviderEvent`, job
  `payment-requests`). No live provider adapter is shipped or verified, so the feature stays
  hidden until one is registered and configured. See [PAYMENTS.md](PAYMENTS.md).
- **Credit notes** correct an issued invoice without changing it. A credit note lists what is
  credited (description, quantity, unit price), takes VAT at the invoice's rate, and is numbered
  `CN-YYYY-000001` from its own gapless sequence. Issuing one locks the invoice row and is refused
  when the invoice is not open (ISSUED or PARTIALLY_PAID) or when the total exceeds what is still
  owed (total − paid − credited); a database CHECK keeps `amountPaid + amountCredited ≤ total`. An
  invoice settled by credit notes alone becomes CREDITED; one settled partly by payments becomes
  PAID. Voiding a credit note needs a reason and gives the amount back to the invoice; an invoice
  with credit notes cannot be voided until they are. Balances, reminders, aging, the dashboard and
  the sales report subtract credit notes (revenue by the credit note's issue date), and the
  customer portal lists them. Issuing and voiding need `invoices.approve`; viewing and the CSV
  export need `invoices.view` and `invoices.export`. Refunds and credit carried to later invoices
  are not supported.
- **Customer account statements** are computed from the documents, not stored. For one customer,
  currency and period (default: the last three calendar months to today; at most five years;
  never past today) a statement gives the opening balance, every entry dated in the period with a
  running balance, and the closing balance. Invoices and credit notes are dated by their issue
  date, payments by the day received, and voids by the day they happened (workspace timezone). A
  voided document keeps its original entry and gains a reversing one, so a statement for an
  earlier period never changes after the fact (tested). Balance = invoices − credit notes −
  payments; for a period ending today it equals the open invoices less unapplied credit. Today's
  open invoices and aging are shown alongside, as of today. Staff need `invoices.view` and
  `payments.view` and access to every branch (payments are not per branch, so a branch-limited
  user gets 403 `STATEMENT_NEEDS_ALL_BRANCHES`); portal users get only their own account
  (`portal_billing.view`). Both can download the PDF, printed in the reader's language. Balances
  on the customer page, the customer list and the portal are in the customer's own currency;
  other currencies appear on the statement.
- **Quotations** offer a customer prices before or between contracts. A draft (customer,
  subject, validity date, terms and up to 100 lines) can be edited or deleted; VAT follows the
  workspace setting and the currency the customer's. A line may name a service and linen type
  (the form then fills in the description and the customer's current price), or describe any
  other charge. Sending assigns `QUO-YYYY-000001` from a gapless sequence (a concurrent second
  send is refused and rolled back, so no number is skipped) and freezes it; a database CHECK
  keeps a number on every sent quotation and none on drafts. The customer accepts or declines it
  in the portal (`portal_billing.view` and `portal.approve`), or staff record the answer they got
  by phone or email; either way the change is a conditional update on a SENT, still-valid row, so
  two answers cannot both win. A sent quotation past its validity date shows as expired (derived,
  not stored) and can only be cancelled or copied into a new draft; quotations are revised by
  copying, never by changing a sent one. An accepted quotation whose priced lines are in the
  customer's currency can be turned, once, into a customer price list valid from today
  (`quotations.approve` and `pricing.create`); that list prices the customer's new orders unless
  an active contract names another. Sending notifies the customer's portal users; a portal answer
  notifies staff with `quotations.approve`. Quotations are not emailed and are not branch-scoped
  (they belong to the customer). Branch managers and accountants get the `quotations.*`
  permissions by default.
- **Recurring invoices** bill a customer every week, month or quarter, in arrears. A schedule
  names the customer, branch, start date (at most 92 days back), an optional end date, fixed
  charges (rental, a service fee) and whether to add the customer's delivered, not yet invoiced
  orders of that branch. Period _n_ starts _n_ periods after the start date (monthly periods keep
  the start day, clamped to short months) and is billed on the day after it ends, in the
  workspace's time zone. The job `recurring-invoices` (`jobs/recurring-invoices.ts`, every 30
  minutes, advisory-locked like the other jobs) bills each due period, catching up at most 13 at
  a time: it drafts an invoice through the same `draftInvoice` as staff do (VAT at the workspace
  rate; fixed charges carry the period in their description; orders delivered before the billing
  day are added, per-kg orders not yet weighed wait and are mentioned on the run) and, if the
  schedule says so, issues it. A period with nothing to bill is recorded as skipped. Billing a
  period and moving the schedule on happen in the invoice's own transaction through a
  conditional update on the period index, so a period is billed once even when two instances or
  "Bill now" race; `RecurringInvoiceRun` is unique per schedule and period. The job has no user
  of its own: a schedule runs as its acting user (whoever last created, saved or resumed it),
  whose account, `invoices.create` (and `invoices.approve` for automatic issuing), branch access
  and workspace subscription are checked at every run. If a check fails, the period is recorded
  as FAILED, is not skipped, and is retried on the next run; the acting user and invoice
  approvers are notified once. Drafts notify `invoices.approve` holders at the branch. Paused
  schedules bill nothing, and resuming skips the periods that ended meanwhile (their delivered
  orders still reach the next invoice). Once a period has been billed, customer, frequency and
  start date are fixed; an ended schedule cannot change. Managing schedules needs
  `invoices.create`; reading them `invoices.view`; both are branch-scoped. Invoices made this way
  link back to their schedule and period.
- PDFs (invoice, receipt, delivery note, credit note, statement, quotation) are generated server-side with pdfkit and state that they
  are not fiscal (EFD) receipts.

### 5.5 Production, inventory, people and costing _(Phase 3 — implemented)_

```mermaid
erDiagram
  Branch ||--o{ Machine : ""
  Machine ||--o{ MaintenanceRecord : ""
  MaintenanceRecord |o--o| Expense : "cost"
  Branch ||--o{ ProductionBatch : ""
  Machine |o--o{ ProductionBatch : ""
  Employee |o--o{ ProductionBatch : "operator"
  ProductionBatch ||--o{ ProductionBatchOrder : ""
  LaundryOrder ||--o{ ProductionBatchOrder : ""
  LaundryOrder ||--o{ QualityInspection : ""
  InventoryItem ||--o{ StockLevel : "per branch"
  InventoryItem ||--o{ StockMovement : ""
  ProductionBatch |o--o{ StockMovement : "consumption"
  Supplier ||--o{ PurchaseOrder : ""
  PurchaseOrder ||--o{ PurchaseOrderLine : ""
  PurchaseOrder ||--o{ GoodsReceipt : ""
  GoodsReceipt ||--o{ GoodsReceiptLine : ""
  GoodsReceipt |o--o{ StockMovement : "receipt"
  Branch ||--o{ UtilityReading : ""
  Department |o--o{ Employee : ""
  User |o--o| Employee : "login"
  Employee ||--o{ Shift : ""
  Employee ||--o{ AttendanceRecord : ""
  Shift |o--o| AttendanceRecord : ""
  Machine {
    enum type "WASHER|DRYER|IRONER|BOILER|PUMP|GENERATOR|OTHER"
    enum status "OPERATIONAL|UNDER_MAINTENANCE|BROKEN_DOWN|RETIRED"
    decimal capacityKg
    int cycleMinutes
    decimal powerKw "rating, estimates only"
    decimal waterLitresPerCycle "rating, estimates only"
    decimal operatingHours
    date nextMaintenanceDue
  }
  ProductionBatch {
    string batchNumber "BAT-YYYY-000001"
    enum stage "WASH|DRY|IRON"
    enum status "PLANNED|RUNNING|COMPLETED|CANCELLED"
    decimal weightKg "measured load"
    bool isRewash
    int expectedMinutes "machine cycle at start"
    decimal energyKwh "machine meter, if read"
    decimal waterLitres "machine meter, if read"
  }
  StockMovement {
    enum type "OPENING|RECEIPT|CONSUMPTION|ADJUSTMENT|TRANSFER_IN|TRANSFER_OUT"
    decimal quantity "signed"
    decimal unitCost "weighted average for outbound"
    decimal totalCost "signed"
    decimal balanceAfter
  }
  Expense {
    string expenseNumber "EXP-YYYY-000001"
    enum category "ELECTRICITY|WATER|FUEL|RENT|SALARIES|MAINTENANCE|SUPPLIES|TRANSPORT|OTHER"
    enum status "PENDING|APPROVED|REJECTED"
    string branchId "null = whole workspace"
  }
```

**Production.** A batch is one machine load at one stage. Creating it checks that the machine is
the right type for the stage, at the batch's branch and `OPERATIONAL` (machines that are broken
down, under maintenance or retired cannot be assigned), that the load fits the rated capacity,
that the operator is an active employee of the branch, and that each order is at the branch, in
a status the stage accepts and not on another open batch of that stage. Starting a batch locks
the machine row (one running batch per machine), records the expected cycle time and moves the
orders on through the order workflow (wash → `WASHING`, dry → `DRYING`, iron → `IRONING`); a
batch running past its expected time plus 10 minutes is flagged as delayed. Completing it adds
the run time to the machine's hour meter. The production board (queues per stage, running loads,
machine availability, today's kilograms against the branch's daily target) is refreshed over
Socket.IO. The workload forecast is labelled as an estimate.

**Maintenance.** A reported breakdown sets the machine to `BROKEN_DOWN` and alerts supervisors;
work in progress sets `UNDER_MAINTENANCE`; completion restores `OPERATIONAL`, moves the next due
date by the machine's interval and, when it has a cost, creates a `PENDING` maintenance expense
for approval. An hourly job inside the API notifies supervisors of maintenance due within three
days or overdue, once per due date.

**Quality control.** An inspection answers a fixed checklist for an order in `QUALITY_CONTROL`.
A failed inspection sends the order to `REWASH_REQUIRED` (it then joins a rewash batch); a passed
one moves it to `PACKING` when recorded or approved by someone with `quality.approve`. Stained
and damaged pieces become linen discrepancies. Photos are checked by content and served through
signed URLs.

**Inventory.** Stock is kept per item and branch. Every change is an append-only
`StockMovement` written by one function (`postStockMovement`) inside the caller's transaction: it
locks the `StockLevel` row (`SELECT … FOR UPDATE`), refuses to go below zero
(`INSUFFICIENT_STOCK`), values outbound movements at the current weighted average cost and
recomputes the average on receipts, and stores the balance after the movement. Movements are
never edited or deleted; corrections are adjustments (which need `inventory.approve`). Low-stock
alerts are sent once when a level falls to its reorder level and re-armed when it recovers.
Purchase orders (draft → approved → partially received → received, or cancelled/closed) receive
goods through numbered goods receipts that post receipt movements at the order line's cost.

**Expenses and utility meters.** Expenses are recorded by branch or for the whole workspace and
counted in reports only once approved. Utility meter readings (electricity in kWh, water in m³)
must increase over time; consumption is the difference between readings.

**People.** Employees may be linked to a login. Hourly cost is shown only to users who can edit
employees and is redacted from audit diffs. Shifts cannot overlap; clock-in links the covering
shift and marks lateness after a 5-minute grace; a shift that ends without a clock-in is shown as
absent.

**Costing.** Reports separate what was measured from what was derived. Every cost component
carries a basis:

| Basis        | Meaning                                                                                     | Examples                                                                 |
| ------------ | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `MEASURED`   | An amount recorded in LinenFlow                                                             | Approved expenses; stock consumed, valued at its weighted average cost   |
| `CALCULATED` | A measured quantity multiplied by a rate set in the workspace                               | Meter readings × tariff; a batch's own meter × tariff; attendance × rate |
| `ESTIMATED`  | Derived from equipment ratings, not measured                                                | Rated kW × run time; rated litres per cycle                              |
| `ALLOCATED`  | A share of costs that belong to the whole workspace, split by kilograms washed              | Workspace-wide rent shown in a branch report                             |
| `MISSING`    | Nothing was recorded (or no tariff is set); left out of the total and shown as not recorded | —                                                                        |

- _Batch cost_ = chemicals consumed on the batch + electricity + water. Electricity and water come
  from the batch's own meter readings when present (calculated) or from the machine's ratings and
  the run time (estimated). Labour is not costed per batch.
- _Cost per kg_ for a period = (chemicals consumed + electricity + water + labour + maintenance +
  overheads) ÷ kilograms of wash batches completed. For electricity and water the most direct
  source wins: approved utility bills (measured), then meter readings × tariff (calculated), then
  the batches' figures. Labour is approved salary expenses, else attendance hours × hourly cost.
  Revenue per kg uses TZS invoices issued in the period (excluding VAT); invoices in other
  currencies and expenses still pending approval are counted and reported but left out.
- _Customer profitability_ shares each batch's cost among its orders by weighed load, else by the
  orders' estimated weight (items × standard weight), else equally; the rest of the period's cost
  is allocated by each customer's washed kilograms.

Tests (`apps/api/test/costing.test.ts`) check these figures against hand-calculated values.

Credit notes, customer account statements, quotations and recurring invoices were added later
(§5.4). Linen
bags, scan events and customer complaints arrived in Phase 4 (§5.6).

### 5.6 Customer experience: portal, scanning, signatures and offline _(Phase 4 — implemented)_

```mermaid
erDiagram
  Customer ||--o{ User : "portal accounts"
  Customer ||--o{ CollectionRequest : ""
  CollectionRequest ||--o{ CollectionRequestLine : ""
  CollectionRequest |o--o| LaundryOrder : "becomes"
  Customer ||--o{ Complaint : ""
  Complaint ||--o{ ComplaintMessage : ""
  Complaint }o--o| LaundryOrder : "about"
  Complaint }o--o| Invoice : "about"
  LaundryOrder ||--o{ OrderBag : ""
  OrderBag ||--o{ ScanEvent : ""
  DeliveryStop |o--o| Attachment : "signature"
  User ||--o{ IdempotencyRecord : ""
```

**Customer portal.** A portal account is a `User` with a role whose audience is `CUSTOMER` and a
`customerId`. Authentication refuses an account where the two disagree. Portal routes
(`/api/v1/portal/*`, `audience: 'CUSTOMER'`) take the customer from the session, never from the
request, and every query filters by it: another customer's order, invoice, complaint, request or
signature returns 404. Staff routes refuse portal accounts, and portal routes refuse staff.
Portal users see orders and their progress, item counts per stage, linen issues, deliveries with
signatures and photos, invoices and their balance, payments, agreements (contracts and price
lists), and a monthly report (screen and PDF). They can request collections, confirm or dispute
deliveries, and raise and follow complaints. Staff manage portal accounts from the customer's
**Portal access** tab (`customers.view` with `users.view`, `users.create` or `users.edit`). Internal complaint notes are never
returned to the portal.

**Collection requests** are reviewed by staff (`orders.create`): accepted (which creates the
collection order) or declined with a reason. **Complaints** have a number, category, priority,
assignee, conversation and resolution, and can be raised by staff for a customer too.

**Scanning.** Orders get numbered bags (`OrderBag`, a per-tenant unique code), printed as
Code 128 / QR labels (PDF). The `/scan` screen reads codes with the camera (`BarcodeDetector`,
else ZXing) or a keyboard-wedge scanner, resolves orders, bags and batches, and records
checkpoint scans (`ScanEvent`). Each scan has a client event id, so a scan replayed by the
offline outbox is recorded once; scans older than 7 days are refused.

**Signatures and photos.** Completing a delivery stop can carry a drawn signature (PNG, at most
300 KB) and hand-over photos (PNG/JPEG, at most 1 MB each). The API checks the real type from
magic bytes, stores them as attachments and serves them through signed, expiring links.

**Real-time notifications.** Notifications have a type (`area.event`) and parameters; the web app
renders the text in the reader's language and shows a toast (and a browser notification when
the person allowed it). Portal sockets join only their customer's room
(`customer:{tenantId}:{customerId}`), never the tenant room. Scheduled reminders (late orders,
tomorrow's collections, overdue invoices, expiring contracts) run inside the API process; each is
claimed in `ReminderLog` first, so it is sent once even if two processes run.

**Offline outbox (AD-12).** Driver and operator writes (start or finish a run, record a stop with
its signature and photos, a scan, an order status move) go through `submitFieldAction`: sent at
once when online, else saved in IndexedDB with an idempotency key. The sync engine sends queued
writes in order when the device is back online, on a 30 s timer and when the app becomes
visible; one tab at a time (Web Locks). Network errors never use up attempts; server errors back
off and stop after 6 tries (`failed`); a refusal (for example the stop was already recorded, or
an order status move made from a stale `fromStatus`) becomes a `conflict`. Failed and conflicting
writes stay on the device until a person retries or discards them in the **Sync center**; nothing
is dropped silently. A 401 pauses the queue until the person signs in again. The top-bar
indicator shows offline, waiting and needs-attention counts.

**Idempotency (AD-11).** Mutating field endpoints accept an `Idempotency-Key` header scoped to
(tenant, user, key). A repeat of the same request returns the stored response with
`Idempotent-Replayed: true`; the same key with a different body is refused (422); a repeat while
the first is running gets 409. Server errors and 401/403/408/429 are not stored. Records are kept
for 7 days.

**Localisation.** Every screen, notification, PDF and server message has an English and a
Kiswahili text. A test fails when a key is missing in either language, and another when a
message the API can return has no translation.

Tests: `portal-isolation.test.ts` (portal users against other customers, other tenants and staff
routes), `portal.test.ts` (portal flows), `offline-sync.test.ts` (idempotent replay, key reuse,
stale transitions, stop-already-recorded conflicts, scan replays), `reminders.test.ts`, and the
Playwright specs `portal.spec.ts` and `offline-delivery.spec.ts` (a driver records two stops
offline with a signature; one syncs, the other conflicts and is resolved in the Sync center).

## 6. Folder structure

```
.
├── apps/
│   ├── api/                       Express + Prisma backend
│   │   ├── prisma/                schema.prisma, migrations/, seed.ts
│   │   ├── src/
│   │   │   ├── app.ts             Express app factory (no listen; used by tests)
│   │   │   ├── server.ts          HTTP + Socket.IO bootstrap, graceful shutdown
│   │   │   ├── config/            env parsing (zod) — fails fast on bad config
│   │   │   ├── lib/               prisma, tenant-scoped client, logger, errors, crypto, pagination
│   │   │   ├── middleware/        authenticate, authorize, validate, csrf, rate limits, errors
│   │   │   ├── modules/<module>/  *.routes.ts · *.service.ts · *.schemas.ts (one folder per domain)
│   │   │   ├── integrations/      adapters: email (SMTP | disabled), storage (local disk), …
│   │   │   ├── realtime/          Socket.IO server, tenant rooms, event emitters
│   │   │   ├── openapi/           OpenAPI registry & document generation
│   │   │   └── scripts/           bootstrap (migrations-time catalog sync), create-workspace CLI
│   │   └── test/                  Vitest + Supertest integration tests (real PostgreSQL)
│   └── web/                       React SPA (back office, driver views, portal, platform)
│       ├── src/
│       │   ├── components/ui/     shadcn/ui primitives (owned source, themed)
│       │   ├── components/layout/ AppShell, Sidebar, Topbar, CommandPalette, …
│       │   ├── components/common/ DataTable, EmptyState, ErrorState, PageHeader, …
│       │   ├── features/<domain>/ pages, hooks, api calls, forms per domain
│       │   ├── lib/               api client (token refresh), query client, formatters
│       │   ├── i18n/              i18next setup, en & sw locale files
│       │   └── styles/            Tailwind v4 theme tokens
│       └── e2e/                   Playwright end-to-end tests
├── packages/shared/               permissions catalog, default roles, enums, shared zod schemas
├── docs/                          architecture, deployment, backup, security, design system
├── docker-compose.yml             local infrastructure (PostgreSQL, Mailpit)
├── docker-compose.prod.yml        production-like full stack
└── .github/workflows/ci.yml       lint · typecheck · migrate · test · build
```

## 7. UI design direction

See [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md) for tokens and component rules. Summary:

- **Tone:** calm, dense, trustworthy — an operations tool used all day. Inspired by the restraint of
  Linear and Stripe Dashboard, not their branding.
- **Palette:** deep navy (`#0B1B33` family) for structure and the sidebar, teal (`#0D9488` family)
  as the single primary action colour, slate neutrals, and semantic accents (emerald success,
  amber warning, rose danger, sky info). Status colours are reserved for status.
- **Type:** Inter (variable) with tabular numerals for all figures; 14 px base in data views.
- **Layout:** collapsible sidebar (icon rail, remembered per device; slide-over menu below 1024 px),
  top bar with breadcrumbs, ⌘K command
  palette, notification bell and user menu. Content max-width only on forms.
- **Motion:** 120–200 ms ease-out for overlays and list changes via Framer Motion; respects
  `prefers-reduced-motion`.
- **Mobile operational screens:** 44 px minimum touch targets, bottom action bars, no hover-only
  affordances, small JS payloads per route (code-split), works on 3G.

## 8. Implementation roadmap

| Phase                                                                   | Scope                                                                                                                                                                                                                                                                                                                                                                                       | Exit criteria                                                                                                                                                        |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Foundation** _(implemented)_                                       | Monorepo, Docker, PostgreSQL + Prisma, auth (login, refresh rotation, logout, lockout, password reset, TOTP 2FA), multi-tenancy, RBAC with role editor, users, branches, tenant settings & branding, audit log, notification center (in-app), OpenAPI docs, Socket.IO foundation, design system, app shell, i18n (en/sw), CI                                                                | Typecheck, lint, tests (incl. cross-tenant & permission-bypass) green; migrations apply on clean DB; documented                                                      |
| **2. Commercial MVP** _(implemented)_                                   | Dashboard (real aggregates), customers & locations & contracts, price lists, orders + workflow + Kanban, linen counts & reconciliation, collections & deliveries, invoices & payments (manual records), basic reports, PDFs                                                                                                                                                                 | End-to-end order-to-cash flow verified                                                                                                                               |
| **3. Operational intelligence** _(implemented)_                         | Production batches, machines & maintenance, QC, inventory & purchase orders, employees/shifts/attendance, advanced reports with measured vs estimated costs                                                                                                                                                                                                                                 | Batch costing and cost-per-kg reports verified                                                                                                                       |
| **4. Customer experience** _(implemented)_                              | Customer portal, QR/barcode scanning, digital signatures, real-time notifications, offline outbox for driver/operator flows, full Kiswahili coverage                                                                                                                                                                                                                                        | Offline sync conflict tests; portal isolation tests                                                                                                                  |
| **5. SaaS commercialization** _(implemented, exit criteria partly met)_ | Platform console (operators with mandatory 2FA, roles, audit), plans, limits and feature enforcement with billing UI, subscription lifecycle, support requests, SMS/WhatsApp adapters (not yet run against the providers), mobile-money collection framework (no live provider adapter), internal security review, performance work, multi-instance support, deployment hardening, runbooks | Runbooks written; load test run on development hardware; internal reviews done. **Open:** external security review, staging load test, provider sandbox verification |

## 9. Assumptions

1. One user account belongs to exactly one tenant; a person working for two laundries has two
   accounts. Login therefore asks for the workspace (remembered on the device).
2. VAT in Tanzania is configurable per tenant (default 18 % but **off** until the tenant confirms
   VAT registration). LinenFlow does not claim TRA/EFD compliance; EFD integration would be a
   separate, verified adapter.
3. TZS is the base currency; USD documents store the FX rate used at issue time.
4. Initial deployment is a single region VM or container host; horizontal scaling of the API is
   possible because sessions are stateless (with `RATE_LIMIT_STORE=postgres` and
   `REALTIME_ADAPTER=postgres`; see DEPLOYMENT.md).
5. File uploads are stored on local disk behind the API in Phase 1; the storage adapter interface
   allows an S3-compatible backend later.
