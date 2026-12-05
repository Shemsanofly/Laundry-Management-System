# LinenFlow

LinenFlow is a multi-tenant B2B laundry management platform for commercial laundries in
Zanzibar and mainland Tanzania that serve hotels, hospitals and other businesses.

> **Status: Phase 1 (foundation).** Authentication, multi-tenancy, roles and permissions, users,
> branches, workspace settings, audit log, notifications and the app shell are in place. Orders,
> customers, production, logistics, inventory and finance follow in later phases (see the
> [roadmap](docs/ARCHITECTURE.md#8-implementation-roadmap)). LinenFlow is **not production-ready**:
> see [Known limitations](#known-limitations) and the
> [pre-production checklist](docs/SECURITY.md#pre-production-checklist).

## Stack

| Layer    | Technology                                                                                                                                            |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web      | React 19, TypeScript (strict), Vite, Tailwind CSS 4, shadcn/ui, Framer Motion, TanStack Query and Table, React Router, React Hook Form + Zod, i18next |
| API      | Node.js 22, Express 5, TypeScript, Prisma, Zod, JWT with refresh-token rotation, Socket.IO, OpenAPI (Swagger UI), pino                                |
| Database | MySQL 8                                                                                                                                               |
| Tooling  | pnpm workspaces, ESLint, Prettier, Vitest, Supertest, Playwright, Docker Compose, GitHub Actions                                                      |

## Repository layout

```
apps/api          REST API, Prisma schema and migrations, seed, operator scripts
apps/web          React single-page app, Playwright end-to-end tests
packages/shared   permission catalog, default roles, enums and Zod schemas used by both apps
docs/             architecture, security, deployment, backup and design system
infra/            database init scripts for local development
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

2. Start MySQL and Mailpit (a local mail catcher at http://localhost:8025):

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
Every account uses the password `LinenFlow#2026`. Never run it against a production database.

| Workspace        | Accounts                                                                                                                                    |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `zanzibar-linen` | `owner@`, `manager@`, `reception@`, `supervisor@`, `operator@`, `qc@`, `driver@`, `accounts@` + `zanzibar-linen.test`, one per default role |
| `pemba-laundry`  | `owner@pemba-laundry.test`, a second tenant that makes isolation visible                                                                    |

## Commands

| Command                                       | What it does                                                                   |
| --------------------------------------------- | ------------------------------------------------------------------------------ |
| `pnpm dev`                                    | Shared package watch, API and web dev servers                                  |
| `pnpm build`                                  | Production builds of all packages                                              |
| `pnpm typecheck`                              | TypeScript across the workspace                                                |
| `pnpm lint`                                   | ESLint                                                                         |
| `pnpm format:check`                           | Prettier check (`pnpm format` to fix)                                          |
| `pnpm test`                                   | Unit and API integration tests (the API tests need MySQL and `linenflow_test`) |
| `pnpm e2e`                                    | Playwright end-to-end tests against a throwaway `linenflow_e2e` database       |
| `pnpm db:migrate`                             | Create a migration after a schema change (development)                         |
| `pnpm db:deploy`                              | Apply migrations                                                               |
| `pnpm --filter @linenflow/api openapi:export` | Write `docs/openapi.json`                                                      |

## Documentation

- [Architecture](docs/ARCHITECTURE.md): system design, data model, multi-tenancy, RBAC, roadmap
- [Security](docs/SECURITY.md): controls in place and the pre-production checklist
- [Deployment](docs/DEPLOYMENT.md): Docker Compose, TLS proxy, workspace CLI, upgrades
- [Backup and restore](docs/BACKUP_RESTORE.md)
- [Design system](docs/DESIGN_SYSTEM.md)
- [OpenAPI spec](docs/openapi.json)

## Known limitations

- Phase 1 only: the business modules (customers, orders, linen tracking, production, logistics,
  inventory, invoicing and payments) are not built yet, so the home page shows setup progress,
  not operational metrics.
- No integrations: email works only when SMTP is configured; SMS, WhatsApp and payment providers
  (M-Pesa, Airtel Money, card) are not implemented and show as unavailable. No TRA/EFD
  integration, and LinenFlow makes no regulatory compliance claims.
- Customer portal, offline mode and the platform admin console are planned for later phases.
  Plans are assigned with the CLI; there is no billing.
- Rate limits use an in-process store and Socket.IO has no Redis adapter, so the API runs as a
  single replica for now.
- File storage is the local `uploads` volume.
- Kiswahili translations were written without review by a native speaker.
- The web Docker image builds in CI but has not been run end to end; the API image has.
- No external security review, penetration test or load test has been done.
