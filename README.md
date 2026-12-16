# LinenFlow

LinenFlow is a multi-tenant B2B laundry management platform for commercial laundries in
Zanzibar and mainland Tanzania that serve hotels, hospitals and other businesses.

> **Status: Phases 1–5 built** (foundation, commercial MVP, operational intelligence, customer
> experience and SaaS commercialisation; see the
> [roadmap](docs/ARCHITECTURE.md#8-implementation-roadmap)). LinenFlow is **not production-ready**:
> the independent security review, staging load test and provider verification are still open.
> See [Known limitations](#known-limitations) and the
> [pre-production checklist](docs/SECURITY.md#pre-production-checklist).

## Stack

| Layer    | Technology                                                                                                                                            |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web      | React 19, TypeScript (strict), Vite, Tailwind CSS 4, shadcn/ui, Framer Motion, TanStack Query and Table, React Router, React Hook Form + Zod, i18next |
| API      | Node.js 22, Express 5, TypeScript, Prisma, Zod, JWT with refresh-token rotation, Socket.IO, OpenAPI (Swagger UI), pino                                |
| Database | PostgreSQL 16                                                                                                                                         |
| Tooling  | pnpm workspaces, ESLint, Prettier, Vitest, Supertest, Playwright, Docker Compose, GitHub Actions                                                      |

## Repository layout

```
apps/api          REST API, Prisma schema and migrations, seed, operator scripts
apps/web          React single-page app, Playwright end-to-end tests
packages/shared   permission catalog, default roles, enums and Zod schemas used by both apps
docs/             architecture, security, deployment, backup and design system
infra/            PostgreSQL init scripts (development test database; production app role)
```

## Quick start (development)

Requires Node.js 22, pnpm 10 and Docker.

1. Install dependencies and build the shared package:

   ```bash
   pnpm install
   ```

   ```bash
   pnpm build:shared
   ```

2. Start PostgreSQL and Mailpit (a local mail catcher at http://localhost:8025):

   ```bash
   docker compose up -d
   ```

3. Configure the API, apply migrations and load the demo data:

   ```bash
   cp apps/api/.env.example apps/api/.env
   ```

   ```bash
   pnpm db:deploy
   ```

   ```bash
   pnpm db:seed
   ```

4. Run the API (http://localhost:4000) and the web app (http://localhost:5173):

   ```bash
   pnpm dev
   ```

API documentation is at http://localhost:4000/api/docs in development.

### Demo accounts (seed only)

`pnpm db:seed` is a **development seed**. It creates two demo workspaces with fictional data.
`zanzibar-linen` also gets fictional operations data: a catalog and price lists, five customers
(one with an active contract), vehicles, and orders at each stage of the workflow with collection
and delivery runs, an automatic shortage, an overdue part-paid invoice and a paid one, plus
Phase 3 data: washers, a dryer and an ironer (one broken down), consumables with opening stock, a
supplier with a part-received purchase order, expenses, a week of meter readings, staff with
shifts and attendance, and five days of wash, dry and iron batches with chemical consumption,
QC (including one rewash), delivery and invoicing. Phase 4 adds a customer-portal account for
Shangani Heritage Hotel with a pending and a scheduled collection request, a complaint answered
by staff (with an internal note) and a confirmed delivery. Tariffs, rates and prices are fictional; the
history batches' times are moved back by the seed to spread them over the week.
Every account uses the password `LinenFlow#2026`. Never run it against a production database.

| Workspace        | Accounts                                                                                                                                    |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `zanzibar-linen` | `owner@`, `manager@`, `reception@`, `supervisor@`, `operator@`, `qc@`, `driver@`, `accounts@` + `zanzibar-linen.test`, one per default role |
| `zanzibar-linen` | `portal@shangani-heritage.test`, a customer-portal account (sign in at the same page; it opens the portal)                                  |
| `pemba-laundry`  | `owner@pemba-laundry.test`, a second tenant that makes isolation visible                                                                    |

The seed also creates a platform operator for the console at `/platform`:
`platform@linenflow.test` (super admin, same password). Two-step verification is mandatory, so the
first sign-in asks you to scan a QR code with an authenticator app. `zanzibar-linen` gets an
active subscription with recorded payments and a support request; `pemba-laundry` is on a trial.

## Commands

| Command                                       | What it does                                                                        |
| --------------------------------------------- | ----------------------------------------------------------------------------------- |
| `pnpm dev`                                    | Shared package watch, API and web dev servers                                       |
| `pnpm build`                                  | Production builds of all packages                                                   |
| `pnpm typecheck`                              | TypeScript across the workspace                                                     |
| `pnpm lint`                                   | ESLint                                                                              |
| `pnpm format:check`                           | Prettier check (`pnpm format` to fix)                                               |
| `pnpm test`                                   | Unit and API integration tests (the API tests need PostgreSQL and `linenflow_test`) |
| `pnpm e2e`                                    | Playwright end-to-end tests against a throwaway `linenflow_e2e` database            |
| `pnpm db:migrate`                             | Create a migration after a schema change (development)                              |
| `pnpm db:deploy`                              | Apply migrations                                                                    |
| `pnpm --filter @linenflow/api openapi:export` | Write `docs/openapi.json`                                                           |

## Documentation

- [Architecture](docs/ARCHITECTURE.md): system design, data model, multi-tenancy, RBAC, roadmap
- [Security](docs/SECURITY.md): controls in place and the pre-production checklist
- [Deployment](docs/DEPLOYMENT.md): Docker Compose, TLS proxy, workspace and operator CLIs,
  scaling, load-test results
- [Runbooks](docs/RUNBOOKS.md): deploy, roll back, outages, jobs, operators, payments, secrets,
  incidents
- [Customer messaging](docs/MESSAGING.md): SMS (Africa's Talking) and WhatsApp Cloud API
- [Payment collection](docs/PAYMENTS.md): the mobile-money adapter framework
- [Load testing](apps/api/load/README.md)
- [Backup and restore](docs/BACKUP_RESTORE.md)
- [Design system](docs/DESIGN_SYSTEM.md)
- OpenAPI: [workspace API](docs/openapi.json) and [platform API](docs/platform-openapi.json)

## Known limitations

- Built so far: foundation (Phase 1), the commercial MVP (Phase 2: customers, contracts, price
  lists, orders with the workflow board, linen counts and discrepancies, collection and delivery
  runs, invoices, manually recorded payments, dashboard, reports and PDFs) and operational
  intelligence (Phase 3: production batches and board, machines and maintenance, QC inspections,
  inventory with a stock ledger, suppliers and purchase orders, expenses, utility meters,
  employees, shifts, attendance and costing reports) and customer experience (Phase 4: customer
  portal, collection requests, complaints, bag labels and scanning, delivery signatures and
  photos, real-time notifications and reminders, offline capture for drivers and operators, and
  full Kiswahili) and SaaS commercialisation (Phase 5: platform console for operators, plans,
  subscriptions and limits, workspace billing page, support requests, customer SMS and WhatsApp,
  the mobile-money collection framework, multi-instance support, runbooks), plus credit notes,
  customer account statements, quotations and recurring invoices.
- Statements are not emailed or sent automatically; staff and portal users download them.
  Users limited to some branches cannot open statements, because payments are not per branch.
- Quotations are not emailed either: the customer reads and answers them in the portal, or staff
  record the answer they received. Quantities on a quotation are estimates; invoices still follow
  the linen actually counted.
- Recurring invoices are billed by an in-process job every 30 minutes, so a period is billed up to
  half an hour after its billing day starts (or at once with "Bill now"). Invoices it makes are not
  emailed; drafts wait for review unless the schedule issues them automatically.
- A credit note can only reduce what is still owed on its invoice. Refunds of money already
  received, and credit carried to later invoices, are not supported; record those outside
  LinenFlow.
- Costs are only as good as what is recorded. Energy and water for a batch are estimated from
  machine ratings unless the machine's own meter is read; labour is costed for the period only
  (from salary expenses or attendance × hourly cost), not per batch; overheads are shared by
  kilograms washed. Tariffs are entered by the workspace, not fetched from utilities.
- The production forecast and machine utilisation assume a 10-hour working day; there is no
  per-branch setting yet. The maintenance reminder job runs inside the API process.
- Employees cannot clock themselves in; attendance is recorded by users who can edit employees,
  which the default Production Supervisor role cannot (it can view employees and plan shifts).
- Default roles are copied into a workspace when it is created. Phase 3 gave the Laundry
  Operator read access to inventory (to pick chemicals for a batch) and the QC Officer read
  access to machines; workspaces created earlier keep their roles until an owner edits them.
- Goods received against a purchase order are always dated at the moment they are recorded.
  Cancelling or closing a purchase order needs the same permission as approving one.
- A cancelled batch keeps no cancellation time, and order pages do not yet link to the batches
  and inspections that handled the order.
- Employee pickers list at most 100 employees; search narrows the list. CSV export file names
  use the UTC date.
- Payments are recorded by staff after the money arrives. The mobile-money collection framework
  is built and tested with a test adapter only: **no M-Pesa, Airtel Money or Mixx by Yas adapter
  exists**, so mobile-money requests stay hidden until a verified adapter is added and configured
  ([PAYMENTS.md](docs/PAYMENTS.md)). Invoices use a single VAT rate from the workspace settings
  and are not EFD receipts.
- Dashboard and report figures come from live queries, with no materialised aggregates. The
  development load test (20 000 orders per workspace) found them fast enough. One API instance
  served about 75–80 requests/s, limited by its own CPU, on shared hardware. Writes, many
  live-update connections and several instances were not measured; repeat the test on staging
  ([results](docs/DEPLOYMENT.md#capacity-and-load-test-results)).
- Integrations are off until configured. Email needs SMTP. The SMS (Africa's Talking) and
  WhatsApp Cloud API adapters are built but **were never run against the real providers**:
  their requests were checked against stubs and the providers' SDK or docs. WhatsApp templates
  must be approved in Meta Business Manager first. Whether the consent records meet any
  regulation has not been assessed. There is no TRA/EFD integration, and LinenFlow makes no
  regulatory compliance claims.
- Subscriptions are billed outside LinenFlow. An operator records each payment in the console
  (bank transfer, mobile money, cash); nothing charges a card or wallet automatically, and no
  invoices are issued for subscriptions. Plan changes reach open sessions through a live update,
  or on the next request.
- Accessibility is checked automatically (axe-core, WCAG 2.1 A/AA) on every workspace, portal
  and console page, in both themes for the workspace and portal; there has been no manual
  screen-reader or keyboard-only review.
- Portal accounts are created by staff, who set the first password and pass it on; no invitation
  or notification email is sent to portal users. Portal users get in-app and browser
  notifications only while the app is open; there is no web push or SMS.
- Reminders (late orders, tomorrow's collections, overdue invoices, expiring contracts) run on a
  timer inside the API process, like the maintenance reminders. They are sent once each, but
  nothing runs while the API is down.
- Offline capture covers run start and finish, stop completion (with signature and photos), scans
  and order status moves. Everything else needs a connection. The app shell is cached only in
  production builds, and a driver whose session has ended must be online to sign in again;
  queued work stays on the phone meanwhile. Writes waiting on a phone are only visible on that
  phone until they sync. The installable app uses the SVG logo as its icon; some Android
  launchers expect PNG icons.
- Tracking is by order and bag. Individual items are counted, not tagged, so there is no per-item
  (RFID or per-piece barcode) history.
- Several API instances need `RATE_LIMIT_STORE=postgres`, `REALTIME_ADAPTER=postgres`, sticky
  sessions and shared file storage ([scaling notes](docs/DEPLOYMENT.md#scaling-notes)). This
  setup is tested with two Socket.IO servers in one process, not with several deployed
  instances.
- File storage is the local `uploads` volume.
- Kiswahili translations were written without review by a native speaker.
- The web Docker image builds in CI but has not been run end to end; the API image has.
- The order-to-cash flow (drop-off, workflow, delivery run recorded by the driver, invoice,
  issue, payment) is covered by a Playwright test (`apps/web/e2e/order-to-cash.spec.ts`).
  Collection runs, partial deliveries, failed and not-attempted stops, and voids are covered by
  API tests only.
- Batch costing (plan, start, record chemicals, complete with meter readings, then read the
  batch cost and cost per kg) is covered by `apps/web/e2e/batch-costing.spec.ts`; every Phase 3
  screen is opened by `apps/web/e2e/operations-screens.spec.ts`. Maintenance, purchasing,
  expenses, shifts and attendance flows are covered by API tests only.
- The customer portal (requests, deliveries, complaints, invoices and isolation from other
  customers) is covered by `apps/web/e2e/portal.spec.ts`; recording stops offline, the sync
  conflict and its resolution by `apps/web/e2e/offline-delivery.spec.ts`.
- The run list returns at most 300 runs per query (filter by date or status) and has no paging.
- The overdue flag on invoice lists compares due dates with the UTC date, so it can change up to
  three hours apart from local midnight in East Africa.
- Phase 5 had two internal security reviews, and every finding was fixed and tested
  ([SECURITY.md](docs/SECURITY.md#internal-security-review-phase-5)). **No independent security
  review or penetration test has been done**, and the load test ran on development hardware only.
