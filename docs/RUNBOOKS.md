# Runbooks

Step-by-step procedures for running LinenFlow in production. The commands assume the compose stack
from [DEPLOYMENT.md](DEPLOYMENT.md). For brevity:

```bash
alias lf='docker compose -f docker-compose.prod.yml --env-file .env.production'
```

Every procedure that changes data leaves an audit entry. Operator actions in the platform console
are audited with the operator's identity; command-line actions are audited as `SYSTEM` with
`via: cli`.

## Contents

1. [Deploy a new version](#1-deploy-a-new-version)
2. [Roll back a release](#2-roll-back-a-release)
3. [The API is down or unhealthy](#3-the-api-is-down-or-unhealthy)
4. [The database is unavailable or slow](#4-the-database-is-unavailable-or-slow)
5. [A scheduled job is failing](#5-a-scheduled-job-is-failing)
6. [Platform operators: add, lost phone, locked out, leaver](#6-platform-operators)
7. [Suspend or reactivate a workspace](#7-suspend-or-reactivate-a-workspace)
8. [Record a subscription payment that was made outside the platform](#8-record-a-subscription-payment)
9. [Rotate secrets](#9-rotate-secrets)
10. [Suspected account compromise or data exposure](#10-suspected-compromise)
11. [Restore from backup](#11-restore-from-backup)

---

## 1. Deploy a new version

1. Read the release notes for migrations, new environment variables and breaking changes.
2. Take a database backup ([BACKUP_RESTORE.md](BACKUP_RESTORE.md)) and note its file name.
3. Build and start:
   ```bash
   export LINENFLOW_VERSION=<git tag or commit>
   lf build api web
   lf up -d
   ```
   On start the API container runs `prisma migrate deploy` and the bootstrap (permission catalog
   and default plans), then starts the server. Migrations are additive within a release.
4. Check:
   ```bash
   curl -fsS https://<host>/api/v1/health/ready
   lf logs --since 5m api | grep -E '"level":(50|60)' || echo "no errors"
   ```
5. Sign in to a workspace and to the platform console (`/platform`) and open **System health**:
   every job should show a recent successful run within its interval.

## 2. Roll back a release

- **Code only (no migration in the release):** set `LINENFLOW_VERSION` to the previous tag and
  `lf up -d`.
- **The release had a migration:** migrations are additive, so the previous version runs against
  the newer schema. Roll back the code as above; do not try to "down-migrate". If a migration
  itself failed half-way, `prisma migrate deploy` stops and the container exits. Read
  `lf logs api`, fix the cause, then mark the migration with
  `lf run --rm api npx prisma migrate resolve --rolled-back <name>` only after confirming in
  `psql` that none of its statements were applied (PostgreSQL runs each migration file in one
  transaction, so a failed one normally leaves nothing behind).
- **Data was damaged:** restore from the backup taken in step 2 of the deploy ([§11](#11-restore-from-backup)).

## 3. The API is down or unhealthy

1. `lf ps`: is `api` restarting? `lf logs --tail 200 api`.
2. Typical causes:
   - **Invalid environment:** the API exits at start with `Invalid environment configuration`
     and lists the variables. Fix `.env.production`, then run `lf up -d api`.
   - **Database unreachable:** see [§4](#4-the-database-is-unavailable-or-slow).
   - **Disk full** (uploads volume or Docker): run `df -h` and `docker system df`.
3. `GET /api/v1/health/live` only says the process answers. `GET /api/v1/health/ready` checks the
   database. A 503 from ready while the process runs points at the database.
4. If one request type fails, use the `X-Request-Id` of a failing response and search the logs
   for it: `lf logs api | grep <request id>`.

## 4. The database is unavailable or slow

1. `lf exec postgres pg_isready -U linenflow -d linenflow`
2. Connections and long-running queries:
   ```sql
   SELECT pid, state, now() - query_start AS running_for, left(query, 120)
   FROM pg_stat_activity WHERE datname = 'linenflow' ORDER BY running_for DESC NULLS LAST;
   ```
   A job holds one idle transaction for its whole run: this is the advisory lock that stops two
   instances running the same job. It is expected. Any other session that has been
   `idle in transaction` for minutes is not: end it with `SELECT pg_terminate_backend(<pid>);`.
3. Disk: `lf exec postgres df -h /var/lib/postgresql/data`. If it is full, free space first, then
   restart postgres.
4. Slow pages: enable `pg_stat_statements` (see DEPLOYMENT.md, scaling notes) and look at the top
   queries by total time.

## 5. A scheduled job is failing

Jobs run inside the API process, on one instance at a time. Each run is recorded in `JobRun`, and
the console's **System health** page shows the last run per job.

| Job                      | Interval | What it does                                                                         |
| ------------------------ | -------- | ------------------------------------------------------------------------------------ |
| `reminders`              | 30 min   | Delayed orders, tomorrow's collections, overdue invoices, contracts                  |
| `maintenance-reminders`  | 30 min   | Machine maintenance due                                                              |
| `subscription-lifecycle` | 1 h      | Moves lapsed subscriptions to PAST_DUE and EXPIRED, notifies owners, purges old runs |
| `outbound-messages`      | 1 min    | Sends queued SMS and WhatsApp messages, with retries                                 |
| `payment-requests`       | 1 min    | Asks providers about open mobile-money requests and expires overdue ones             |
| `recurring-invoices`     | 30 min   | Bills recurring invoice periods that have ended (drafts, or issues if set)           |

1. Read the error on the System health page, or:
   ```sql
   SELECT job, instance, status, "startedAt", "finishedAt", error FROM "JobRun"
   WHERE status <> 'SUCCEEDED' ORDER BY id DESC LIMIT 20;
   ```
2. A `RUNNING` row older than an hour belongs to a process that died. It is harmless: the lock
   was released with the connection, and the next run proceeds.
3. Jobs are idempotent: reminders and messages are claimed before they are sent, and a recurring
   invoice period is billed once (a failed period is retried, never skipped), so a repeated
   run does not send twice. After fixing the cause, restart the API, or wait for the next interval.

## 6. Platform operators

Two-step verification (an authenticator app) is mandatory for operators. The console can also
manage operators (Operators page, super-admins only). The command line below works even when
nobody can sign in. In the production container the command is
`lf exec api node dist/scripts/operator.js …`.

| Situation                          | Command                                                                                                                                                        |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| List operators                     | `operator list`                                                                                                                                                |
| First super-admin / new operator   | `printf '%s' "$PASSWORD" \| lf exec -T api node dist/scripts/operator.js create --email ops@example.com --name "Ops Name" --role SUPER_ADMIN --password-stdin` |
| Lost phone (set up two-step again) | `operator reset-2fa --email ops@example.com` (also ends their sessions)                                                                                        |
| Locked out after failed sign-ins   | `operator unlock --email ops@example.com`                                                                                                                      |
| Leaver                             | `operator disable --email ops@example.com` (ends their sessions immediately)                                                                                   |

- Read the password from a password manager into the variable. Never put it on the command line,
  where it would end up in the shell history.
- Before resetting two-step verification, confirm the request out-of-band (a call to a known
  number). A reset lets the next person who knows the password enrol their own device.
- Restrict the console to office or VPN addresses with `PLATFORM_ALLOWED_IPS` (comma-separated
  IPs or CIDR ranges). Check that `TRUST_PROXY_HOPS` matches your proxies, otherwise every request
  appears to come from the proxy's address.

## 7. Suspend or reactivate a workspace

Use the console: **Workspaces → the workspace → Suspend** (a reason is required). Suspension
signs out all of the workspace's users and blocks sign-in with "This workspace is not active".
Data is kept. **Reactivate** reverses it. Cancelling a workspace also blocks access but keeps the
data, for the retention period agreed in the contract.

A workspace whose subscription lapses is not suspended: it becomes read-only (people can sign
in, read and export, contact support and see Billing) until a payment is recorded.

## 8. Record a subscription payment

Subscription payments are collected outside the platform (bank transfer, mobile money, cash) and
recorded by an operator with the BILLING or SUPER_ADMIN role:

1. **Workspaces → the workspace → Subscription → Record payment**. Enter the amount, currency,
   method, the bank or mobile-money reference, the date paid and the period it covers.
2. The subscription becomes active for that period, and the workspace leaves trial or read-only
   mode at once.
3. A mistaken payment is **voided** with a reason, never edited or deleted. The period is then
   recalculated from the remaining payments.

## 9. Rotate secrets

| Secret                     | Effect of rotating                                                                                                                         | How                                                                                                                     |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `JWT_ACCESS_SECRET`        | All access tokens become invalid; browsers refresh silently (refresh tokens are database records), so users notice nothing beyond a retry. | Set a new value (`openssl rand -base64 48`), `lf up -d api`.                                                            |
| `FILE_SIGNING_SECRET`      | File links already handed out stop working; pages fetch new ones.                                                                          | Same as above.                                                                                                          |
| `ENCRYPTION_KEY`           | **Encrypted data becomes unreadable**: two-step verification secrets of workspace users and operators.                                     | Don't rotate it casually. If it leaked: rotate, then reset two-step verification for every user (they set it up again). |
| Database passwords         | The API cannot connect until it has the new password.                                                                                      | `ALTER ROLE linenflow PASSWORD '…'` in psql, update `.env.production`, `lf up -d api`.                                  |
| SMTP / SMS / WhatsApp keys | Messages fail (and are retried) until updated.                                                                                             | Update the provider console and `.env.production`, `lf up -d api`.                                                      |

## 10. Suspected compromise

1. **Contain:**
   - a workspace user: an administrator of the workspace disables the user, or the operator
     suspends the workspace;
   - an operator: `operator disable`.
2. **End sessions:**
   - disabling a user or operator ends their sessions on their next request;
   - for every workspace user at once, rotate `JWT_ACCESS_SECRET` and
     `UPDATE "UserSession" SET "revokedAt" = now(), "revokeReason" = 'incident' WHERE "revokedAt" IS NULL;`.
3. **Investigate:** use the audit log. Workspace-level entries are on the workspace's own Audit
   page and in the console. Platform-level entries (operator sign-ins, privileged reads of
   workspace data, plan and payment changes) are on the console's Audit log page. Also check the
   API logs by request id and IP.
4. **Preserve:** take a database backup before cleaning anything up.
5. **Notify** the affected workspaces and any regulator as your obligations require. This runbook
   does not assess regulatory obligations.

## 11. Restore from backup

See [BACKUP_RESTORE.md](BACKUP_RESTORE.md). Restore into a new database first and check it.
Then stop the API, swap the databases, and start the API.
