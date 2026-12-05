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

| #     | Decision                                                                                                                                                | Rationale                                                                                                                                                           |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AD-1  | **Modular monolith** (one API service, one SPA) in a pnpm monorepo                                                                                      | Small team, one deployable, clear module boundaries. Modules can be extracted later if load requires it.                                                            |
| AD-2  | **Shared-database, shared-schema multi-tenancy** with a `tenantId` column on every tenant-owned row                                                     | Cheapest to operate on MySQL, simple backups/migrations. Isolation is enforced in the backend at two layers (see §4).                                               |
| AD-3  | **MySQL 8 + Prisma 6**                                                                                                                                  | Required stack. Prisma gives type-safe queries, migrations and transaction APIs. Money uses `DECIMAL(14,2)`; quantities use `DECIMAL(12,3)` (kg) or `INT` (pieces). |
| AD-4  | **Express 5 + Zod 4 + zod-to-openapi**                                                                                                                  | Express 5 forwards async errors natively. Zod schemas are the single source for runtime validation _and_ the OpenAPI document, so docs cannot drift from behavior.  |
| AD-5  | **Short-lived JWT access tokens (15 min) in memory + opaque refresh tokens (30 days) in an HttpOnly cookie**, rotated on every use with reuse detection | Access tokens never touch `localStorage` (XSS-resistant). A stolen refresh token that is replayed revokes the whole token family.                                   |
| AD-6  | **Permission-based RBAC** (`resource.action` keys) with per-tenant, editable roles                                                                      | Owners can tailor roles; code only checks permissions, never role names.                                                                                            |
| AD-7  | **Separate realm for platform administrators** (`PlatformUser` table, separate token audience)                                                          | A tenant credential can never escalate to platform scope by flipping a flag.                                                                                        |
| AD-8  | **Socket.IO rooms per tenant (and per branch / customer)** with JWT handshake                                                                           | Real-time Kanban/production boards without leaking events across tenants.                                                                                           |
| AD-9  | **Adapter pattern for every external integration** (email, SMS, WhatsApp, payment providers, file storage)                                              | Integrations stay disabled until configured; providers are replaceable. No simulated successes.                                                                     |
| AD-10 | **Append-only financial & inventory ledgers**                                                                                                           | Finalized invoices are immutable; corrections are credit notes / reversing stock movements. Historical accuracy is preserved.                                       |
| AD-11 | **Idempotency keys** on mutating operational and financial endpoints _(Phase 2+)_                                                                       | Safe retries from flaky mobile connections and offline sync queues.                                                                                                 |
| AD-12 | **Offline capture via an IndexedDB outbox** for selected driver/operator actions _(Phase 4)_                                                            | Never silently discards unsynced data; conflicts are surfaced to the user.                                                                                          |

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
    JOBS[Scheduled jobs<br/>reminders, recurring collections]
  end
  DB[(MySQL 8)]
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

### 5.2 Customers, contracts & pricing _(Phase 2)_

```mermaid
erDiagram
  Customer ||--o{ CustomerLocation : "has sites"
  Customer ||--o{ ContactPerson : ""
  Customer ||--o{ Contract : "signs"
  Contract ||--o{ ServiceAgreement : "SLA terms"
  Customer ||--o{ PriceList : "customer-specific"
  PriceList ||--o{ PricingRule : ""
  Service ||--o{ PricingRule : ""
  LinenCategory ||--o{ PricingRule : ""
  Customer ||--o{ CollectionSchedule : "recurring pickups"
  Customer {
    string id PK
    string tenantId FK
    string code UK
    string name
    enum type "HOTEL|VILLA|HOSPITAL|RESTAURANT|SPA|TOUR|OTHER"
    decimal creditLimit
    int paymentTermsDays
    string currency
    datetime deletedAt
  }
  Contract {
    string id PK
    string customerId FK
    date startDate
    date endDate
    enum status
    string attachmentId FK
  }
  ServiceAgreement {
    string id PK
    string contractId FK
    int turnaroundHours
    decimal maxLossRatePct
    json terms
  }
  PricingRule {
    string id PK
    string priceListId FK
    string serviceId FK
    string linenCategoryId FK
    enum unit "PIECE|KG"
    decimal unitPrice
    decimal expressSurchargePct
    date validFrom
    date validTo
  }
```

### 5.3 Orders, linen tracking & production _(Phases 2–3)_

```mermaid
erDiagram
  Customer ||--o{ LaundryOrder : places
  CustomerLocation ||--o{ LaundryOrder : "collected from"
  LaundryOrder ||--o{ OrderItem : contains
  LinenCategory ||--o{ OrderItem : ""
  LaundryOrder ||--o{ OrderStatusHistory : "lifecycle"
  LaundryOrder ||--o{ LinenBag : "packed in"
  LinenBag ||--o{ LinenTrackingEvent : ""
  OrderItem ||--o{ LinenTrackingEvent : "count checkpoints"
  LaundryOrder ||--o{ Discrepancy : "reconciliation"
  Discrepancy ||--o{ DiscrepancyAdjustment : "approved adjustments"
  ProductionBatch ||--o{ BatchOrderItem : ""
  OrderItem ||--o{ BatchOrderItem : ""
  Machine ||--o{ ProductionBatch : runs
  Machine ||--o{ MaintenanceRecord : ""
  LaundryOrder ||--o{ QualityInspection : ""
  QualityInspection ||--o{ InspectionFinding : ""
  ProductionBatch ||--o{ ChemicalConsumption : ""
  LaundryOrder {
    string id PK
    string tenantId FK
    string branchId FK
    string orderNumber "unique per tenant"
    string customerId FK
    enum status "13 workflow + exception states"
    enum priority
    bool isExpress
    decimal totalWeightKg
    datetime expectedAt
    int version "optimistic locking"
  }
  OrderItem {
    string id PK
    string orderId FK
    string linenCategoryId FK
    enum ownership "CUSTOMER|LAUNDRY"
    int qtyCollected
    int qtyReceived
    int qtyProcessed
    int qtyRejected
    int qtyDamaged
    int qtyLost
    int qtyReturned
    decimal unitPrice
  }
  OrderStatusHistory {
    bigint id PK
    string orderId FK
    enum fromStatus
    enum toStatus
    string actorUserId FK
    string note
    datetime at
  }
  LinenTrackingEvent {
    bigint id PK
    string tenantId FK
    string orderItemId FK
    string bagId FK
    enum checkpoint "COLLECTED|RECEIVED|SORTED|PROCESSED|QC|PACKED|DELIVERED|RETURNED"
    int quantity
    string scannedCode
    string actorUserId FK
  }
  ProductionBatch {
    string id PK
    string batchNumber
    string machineId FK
    enum stage "WASH|DRY|IRON"
    decimal weightKg
    datetime startedAt
    datetime completedAt
  }
  Machine {
    string id PK
    string branchId FK
    enum type "WASHER|DRYER|IRONER|BOILER|PUMP|GENERATOR|OTHER"
    decimal capacityKg
    enum status "AVAILABLE|IN_USE|MAINTENANCE|BROKEN|RETIRED"
    decimal operatingHours
  }
```

**Order workflow (validated server-side by a transition table in `packages/shared`):**

```mermaid
stateDiagram-v2
  [*] --> SCHEDULED_COLLECTION
  SCHEDULED_COLLECTION --> COLLECTED --> RECEIVED --> COUNTED_SORTED --> WASHING --> DRYING --> IRONING --> QUALITY_CONTROL --> PACKING --> READY_FOR_DELIVERY --> OUT_FOR_DELIVERY --> DELIVERED --> COMPLETED
  QUALITY_CONTROL --> REWASH_REQUIRED --> WASHING
  QUALITY_CONTROL --> QC_REJECTED
  OUT_FOR_DELIVERY --> PARTIALLY_DELIVERED --> OUT_FOR_DELIVERY
  note right of SCHEDULED_COLLECTION
    ON_HOLD reachable from any active state (returns to previous)
    CANCELLED reachable before WASHING (needs orders.approve after)
    DAMAGED / MISSING are item-level flags raising Discrepancies
  end note
```

### 5.4 Logistics, inventory, finance, people _(Phases 2–3)_

```mermaid
erDiagram
  CollectionRequest }o--|| Customer : ""
  CollectionRequest ||--o| LaundryOrder : "becomes"
  DeliveryRun ||--o{ DeliveryStop : ""
  DeliveryRun }o--|| Vehicle : ""
  DeliveryRun }o--|| User : "driver"
  DeliveryStop }o--|| LaundryOrder : ""
  DeliveryStop ||--o{ ProofOfDelivery : "signature, photos, counts"
  Supplier ||--o{ PurchaseOrder : ""
  PurchaseOrder ||--o{ PurchaseOrderLine : ""
  InventoryItem ||--o{ StockMovement : "append-only ledger"
  InventoryItem ||--o{ BranchStock : "per branch"
  Invoice ||--o{ InvoiceLine : ""
  Invoice ||--o{ PaymentAllocation : ""
  Payment ||--o{ PaymentAllocation : ""
  Invoice ||--o{ CreditNote : "corrections"
  Customer ||--o{ Invoice : ""
  Quotation ||--o| Invoice : "converts"
  RecurringInvoiceTemplate ||--o{ Invoice : generates
  Expense }o--o| Supplier : ""
  User ||--o{ Shift : ""
  User ||--o{ AttendanceRecord : ""
  Invoice {
    string id PK
    string invoiceNumber "unique per tenant"
    enum status "DRAFT|ISSUED|PARTIALLY_PAID|PAID|VOID"
    string currency
    decimal fxRateToBase
    decimal subtotal
    decimal taxTotal
    decimal total
    decimal amountPaid
    datetime issuedAt "immutable after issue"
  }
  Payment {
    string id PK
    enum method "CASH|BANK_TRANSFER|MOBILE_MONEY|CREDIT"
    string provider "MPESA|AIRTEL|MIXX|null"
    string externalRef
    enum status "RECORDED|PENDING|CONFIRMED|FAILED|REVERSED"
    string idempotencyKey UK
  }
  StockMovement {
    bigint id PK
    string itemId FK
    string branchId FK
    enum type "RECEIPT|CONSUMPTION|ADJUSTMENT|TRANSFER_IN|TRANSFER_OUT|REVERSAL"
    decimal quantity "signed"
    decimal unitCost
    string batchId FK
    string reversesId FK
  }
```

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
│   │   └── test/                  Vitest + Supertest integration tests (real MySQL)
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
├── docker-compose.yml             local infrastructure (MySQL, Mailpit)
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

| Phase                              | Scope                                                                                                                                                                                                                                                                                                                   | Exit criteria                                                                                                   |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| **1. Foundation** _(this release)_ | Monorepo, Docker, MySQL + Prisma, auth (login, refresh rotation, logout, lockout, password reset, TOTP 2FA), multi-tenancy, RBAC with role editor, users, branches, tenant settings & branding, audit log, notification center (in-app), OpenAPI docs, Socket.IO foundation, design system, app shell, i18n (en/sw), CI | Typecheck, lint, tests (incl. cross-tenant & permission-bypass) green; migrations apply on clean DB; documented |
| **2. Commercial MVP**              | Dashboard (real aggregates), customers & locations & contracts, price lists, orders + workflow + Kanban, linen counts & reconciliation, collections & deliveries, invoices & payments (manual records), basic reports, PDFs                                                                                             | End-to-end order-to-cash flow verified                                                                          |
| **3. Operational intelligence**    | Production batches, machines & maintenance, QC, inventory & purchase orders, employees/shifts/attendance, advanced reports with measured vs estimated costs                                                                                                                                                             | Batch costing and cost-per-kg reports verified                                                                  |
| **4. Customer experience**         | Customer portal, QR/barcode scanning, digital signatures, real-time notifications, offline outbox for driver/operator flows, full Kiswahili coverage                                                                                                                                                                    | Offline sync conflict tests; portal isolation tests                                                             |
| **5. SaaS commercialization**      | Platform console, plans/limits enforcement UI, payment provider adapters (sandbox-verified only), SMS/WhatsApp adapters, security review, performance work, deployment hardening                                                                                                                                        | External security review; load test; runbooks                                                                   |

## 9. Assumptions

1. One user account belongs to exactly one tenant; a person working for two laundries has two
   accounts. Login therefore asks for the workspace (remembered on the device).
2. VAT in Tanzania is configurable per tenant (default 18 % but **off** until the tenant confirms
   VAT registration). LinenFlow does not claim TRA/EFD compliance; EFD integration would be a
   separate, verified adapter.
3. TZS is the base currency; USD documents store the FX rate used at issue time.
4. Initial deployment is a single region VM or container host; horizontal scaling of the API is
   possible because sessions are stateless (Socket.IO would then need the Redis adapter).
5. File uploads are stored on local disk behind the API in Phase 1; the storage adapter interface
   allows an S3-compatible backend later.
