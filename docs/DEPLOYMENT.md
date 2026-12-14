# Deployment

This guide covers the Docker Compose stack in `docker-compose.prod.yml`: PostgreSQL 16, the API and
the web front end (nginx). It targets a single VM or container host. Read
[SECURITY.md](./SECURITY.md) before you put real data on a deployment.

```
Internet ──HTTPS──▶ TLS proxy / load balancer ──HTTP──▶ web (nginx :8080) ──▶ api (:4000) ──▶ postgres
                    (Caddy, Traefik, cloud LB…)          SPA + /api proxy       Express           not published
```

## Requirements

- Docker Engine 24+ with Compose v2
- 2 vCPU, 4 GB RAM and 20 GB disk to start (the database and uploads grow with use)
- A DNS name and a TLS-terminating reverse proxy. Cookies are `Secure` in production, so the app
  does not work over plain HTTP.

## First deployment

1. Clone the repository on the host and create the settings file:

   ```bash
   cp .env.production.example .env.production && chmod 600 .env.production
   ```

2. Fill in every value. Generate each secret separately:

   ```bash
   openssl rand -hex 32
   ```

   ```bash
   openssl rand -base64 32
   ```

   - `JWT_ACCESS_SECRET` and `FILE_SIGNING_SECRET`: `openssl rand -hex 32`.
   - `ENCRYPTION_KEY`: `openssl rand -base64 32` (exactly 32 bytes). Store a copy outside the
     host. If you lose it, users must set up two-step verification again.
   - `POSTGRES_PASSWORD` (the database superuser, for administration) and
     `LINENFLOW_DB_PASSWORD` (the API's own role): `openssl rand -hex 24`. Hex keeps the password
     safe inside the connection URL. The `linenflow` role and database are created by
     `infra/postgres/prod-init` the first time the volume starts; the role owns the database (so
     the API can run migrations) but is not a superuser. Changing these variables later does not
     change the passwords stored in an existing volume.
   - `APP_URL`: the public HTTPS origin, for example `https://laundry.example.com`. It is also the
     only allowed CORS origin.

   The API refuses to start if a secret is missing or too short.

3. Build and start:

   ```bash
   docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
   ```

   At start-up the API container:
   1. applies pending migrations (`prisma migrate deploy`)
   2. syncs the permission catalog and the default plans (`dist/scripts/bootstrap.js`, idempotent;
      it never creates demo data)
   3. starts the server as the unprivileged `node` user

4. Check health:

   ```bash
   docker compose -f docker-compose.prod.yml --env-file .env.production ps
   ```

   ```bash
   curl -fsS http://127.0.0.1:8080/api/v1/health/ready
   ```

5. Point your TLS proxy at `http://<host>:${WEB_PORT}` (8080 by default). A minimal Caddyfile:

   ```
   laundry.example.com {
     reverse_proxy 127.0.0.1:8080
   }
   ```

   The proxy must pass `X-Forwarded-For` and `X-Forwarded-Proto` and allow WebSocket upgrades
   (`/api/v1/realtime`). `TRUST_PROXY_HOPS` counts the proxies in front of the API: nginx in the
   web container (1) plus your TLS proxy (1) = 2. If you add a CDN or a second load balancer,
   raise it. A wrong value either lets clients spoof their IP (too high) or makes every request
   share one rate-limit bucket (too low).

## Creating workspaces

With `ALLOW_PUBLIC_SIGNUP=false` (the default), operators create each laundry's workspace and
owner account with the CLI. The password comes from an environment variable so it stays out of
shell history and process listings:

```bash
read -rs OWNER_PASSWORD && export OWNER_PASSWORD
```

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production exec -e OWNER_PASSWORD api node dist/scripts/create-workspace.js --name "Zanzibar Linen Services" --workspace zanzibar-linen --owner-name "Khamis Suleiman" --owner-email owner@example.com --plan professional
```

Plans: `starter`, `professional` and `enterprise`. `--trial-days` overrides `TRIAL_DAYS`. Ask the
owner to change the password and turn on two-step verification at first sign-in.

**Do not run the demo seed (`pnpm db:seed`) on a production database.** It creates accounts
with a published password.

## Platform console (LinenFlow operators)

The operator console is a separate part of the web app at `/platform`, backed by its own API at
`/api/platform/v1`. Operator accounts are not workspace accounts: they have their own sign-in,
mandatory authenticator-app codes, short sessions (`PLATFORM_SESSION_HOURS`, idle timeout
`PLATFORM_IDLE_MINUTES`) and roles (`SUPER_ADMIN`, `SUPPORT`, `BILLING`). Every operator action is
written to the platform audit log.

1. Create the first super-admin with the CLI. Read the password into a variable from your
   password manager, so it never appears on the command line:

   ```bash
   read -rs OPERATOR_PASSWORD
   ```

   ```bash
   printf '%s' "$OPERATOR_PASSWORD" | docker compose -f docker-compose.prod.yml --env-file .env.production exec -T api node dist/scripts/operator.js create --email ops@example.com --name "Ops Name" --role SUPER_ADMIN --password-stdin
   ```

2. Sign in at `https://<APP_URL>/platform/login` and scan the QR code with an authenticator app.
   Further operators can be added from the console's Operators page.
3. Set `PLATFORM_ALLOWED_IPS` to your office or VPN addresses, and check that `TRUST_PROXY_HOPS`
   matches the proxies in front of the API. Otherwise every request appears to come from the
   proxy's address.

The other operator commands (`list`, `reset-2fa`, `unlock`, `disable`, `enable`) and when to use
them are in [RUNBOOKS.md](RUNBOOKS.md#6-platform-operators).

Email (password reset links) stays off until `SMTP_HOST` is set. With it off, the "forgot
password" screen still answers uniformly, but no message is sent: an admin resets the password
from **Users** instead. After you configure SMTP, restart the API and request a reset to your
own account to confirm delivery. The plan page shows the email channel status.

SMS, WhatsApp and payment providers are not implemented in Phase 1 and show as unavailable.

## Upgrades

```bash
git pull
```

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```

1. Take a database backup first ([BACKUP_RESTORE.md](./BACKUP_RESTORE.md)).
2. Migrations run automatically when the new API container starts. Migrations are written to be
   additive. To roll back, restore the backup and deploy the previous version; do not edit the
   `_prisma_migrations` table by hand.
3. The web container serves `index.html` with `no-cache` and hashed assets as immutable, so users
   get the new front end on their next navigation.

### Moving from the MySQL version

LinenFlow used MySQL until December 2026. The switch to PostgreSQL replaced the MySQL migration
history with a single PostgreSQL migration (`20261214090000_init`), so a MySQL installation cannot
be upgraded in place. Earlier builds were never production-ready and held demo data only: deploy
the PostgreSQL stack on a fresh volume and run the seed again if you need the demo data. If an
installation does hold data worth keeping, a tool such as pgloader can copy it into a database
created by the new migration; that path has not been tested, so rehearse it on a copy and check
the record counts and the audit log afterwards.

## Operations

| Task            | Command                                                                                                          |
| --------------- | ---------------------------------------------------------------------------------------------------------------- |
| Logs (JSON)     | `docker compose -f docker-compose.prod.yml --env-file .env.production logs -f api`                               |
| Liveness        | `GET /api/v1/health/live`                                                                                        |
| Readiness (DB)  | `GET /api/v1/health/ready`                                                                                       |
| Restart API     | `docker compose -f docker-compose.prod.yml --env-file .env.production restart api`                               |
| Open a DB shell | `docker compose -f docker-compose.prod.yml --env-file .env.production exec postgres psql -U linenflow linenflow` |

Logs are JSON on stdout (pino) with request IDs. Ship them to your log platform with the Docker
logging driver of your choice; passwords, tokens and cookies are redacted before they are
written.

## Scaling notes

One API instance is enough for the volumes measured below. To run several instances behind a load
balancer:

- **Rate limits.** Set `RATE_LIMIT_STORE=postgres`. The counters then live in the
  `RateLimitCounter` table (an UNLOGGED table, emptied after a database crash) and every instance
  counts the same hits. With the default `memory` store, each instance counts separately.
- **Live updates.** Set `REALTIME_ADAPTER=postgres`. Socket.IO then relays events between
  instances through PostgreSQL `LISTEN/NOTIFY` (`@socket.io/postgres-adapter`), so an order
  changed on one instance reaches browsers connected to another. Enable sticky sessions at the load
  balancer as well: browsers start with a WebSocket, but fall back to HTTP long-polling, which
  only works when each client keeps reaching the same instance. `LISTEN` needs a direct
  PostgreSQL connection (or a session-mode pooler), not a transaction-mode pooler such as
  PgBouncer in its default transaction mode.
- **Scheduled jobs** (reminders, outbound messages, payment requests, subscription lifecycle) can
  run on every instance. Each run takes a PostgreSQL advisory lock, so only one instance does the
  work at a time; the others skip that run. Runs are recorded in `JobRun` and shown on the platform
  console's Health page.
- **Uploaded files** live on the `uploads` volume. Several instances need shared storage
  (NFS or, later, the S3-compatible adapter).
- **Database connections.** Each instance opens a Prisma pool (`connection_limit` in
  `DATABASE_URL`, default `2 × CPUs + 1`) plus, with the PostgreSQL adapter, two connections for
  Socket.IO. Keep the total below PostgreSQL's `max_connections`.

## Capacity and load-test results

Measured during development with `apps/api/load` (procedure in
[apps/api/load/README.md](../apps/api/load/README.md)). The setup:

- **Data:** 10 workspaces with 20 000 orders, 300 customers and 30 000 audit rows each (200 000
  orders in all).
- **Server:** one API process in production mode on PostgreSQL 16, with rate limits off.
- **Machine:** a shared 4-core development container. The load generator ran on the same machine,
  and other work was running there too, so treat these figures as a floor, not a ceiling.
- **Traffic:** a weighted mix of the heaviest read requests (list pages, searches, the order board,
  the dashboard, reports and the audit log).

| Concurrent users | Duration | Requests/s | p50    | p95    | p99    | Errors |
| ---------------- | -------- | ---------- | ------ | ------ | ------ | ------ |
| 5                | 30 s     | 61         | 66 ms  | 177 ms | 247 ms | 0      |
| 20               | 45 s     | 77         | 240 ms | 485 ms | 810 ms | 0      |

What the runs showed:

- **One instance tops out at about 75–80 requests/s on this hardware.** The limit is the Node
  process's CPU (JSON, validation and Prisma work), not the database. At 5 users the API process
  already used about 70% of a core, and from 5 to 20 users latency grew with the queue while
  throughput barely moved. Past this rate, add instances (see [Scaling notes](#scaling-notes))
  rather than database capacity.
- **Database queries stay fast at this volume.**
  - An order search that matches nothing scans a workspace's 20 000 orders in about 6.5 ms.
  - The dashboard's throughput count takes about 6.5 ms.
  - Trigram or extra date indexes are not needed yet. Consider them for search beyond about
    200 000 orders per workspace.
- **Phase 5 tuning:**
  - Aggregation moved into the database for the sales report and the dashboard's finance
    figures, and the dashboard sections now run in parallel.
  - The order board loads its items in one query.
  - Single-request times dropped as follows:

    | Endpoint                | Before | After |
    | ----------------------- | ------ | ----- |
    | Sales report (one year) | 218 ms | 20 ms |
    | Dashboard               | 160 ms | 85 ms |
    | Order board             | 80 ms  | 55 ms |

    The figures in the reports did not change; `test/report-figures.test.ts` checks them.
- **Not measured:**
  - write-heavy traffic, such as many orders created at once;
  - Socket.IO with many connected clients;
  - more than one API instance;
  - the production hardware.

  Repeat the load test on staging before launch.

## Verification status

The API image was built and run end to end during development (on MySQL, before the switch to
PostgreSQL): migrations applied, the permission catalog synced, the health check passed, it ran as
a non-root user and set Secure cookies. On PostgreSQL, the migrations, the demo seed and the
`infra/postgres/prod-init` script were run against PostgreSQL 16 with the same ICU settings as the
compose files, and the API and end-to-end tests pass. The PostgreSQL container image itself could
not be pulled in the development sandbox, so the compose stack has not been started with it. The web image builds in CI (`docker` job) but was not run end to end in the
development sandbox, because the nginx base image could not be pulled there. Run the stack in a
staging environment before the first production deployment.
