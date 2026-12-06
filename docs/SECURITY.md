# Security

This document lists the security controls built so far (Phases 1–4) and what still has to happen before
LinenFlow handles real customer data. Report vulnerabilities privately to the maintainers; do not
open public issues for them.

## Controls in place

### Tenant isolation

- Every tenant-owned table has a `tenantId`. Services use `tenantDb(tenantId)`, a Prisma client
  extension that adds the tenant filter to every read, update and delete and sets `tenantId` on
  every create, for all tenant-scoped models.
- Composite foreign keys (`[tenantId, roleId]`, `[tenantId, branchId]`, `[tenantId, customerId]`,
  `[tenantId, orderId]`, …) make cross-tenant references impossible at the database level for
  required relations. Optional relations (an order's location or price list, a run's vehicle, a
  contract's price list) use plain foreign keys, so the services load the target through the
  tenant-scoped client before linking it.
- The tenant comes from the authenticated session, never from the request body or URL.
- Integration tests (`apps/api/test/tenant-isolation.test.ts`) try to list, filter, update and
  delete another tenant's users, roles, branches, settings, sessions and notifications, to assign
  another tenant's roles and branches, and to sign in to another workspace. Every attempt must
  fail. They also check the Prisma extension directly, including that every model with a
  `tenantId` column is registered with it. Playwright repeats the check through the UI and
  search.
- `apps/api/test/ops-isolation.test.ts` does the same for the Phase 2 resources: another tenant's
  customers, locations, orders, PDFs, invoices, payments, runs, price lists, contracts, vehicles
  and discrepancies must return 404 and never appear in lists, search, the dashboard or reports;
  creating orders, invoices, payments, runs, contracts and price lists that reference another
  tenant's records must fail and leave that tenant's data unchanged. Branch-restricted users
  cannot read or move orders of other branches.
- The Phase 3 suites (`production.test.ts`, `inventory.test.ts`, `people.test.ts`,
  `costing.test.ts`) repeat this for machines, maintenance, batches, inspections, stock, purchase
  orders, suppliers, expenses, meter readings, employees, shifts, attendance and the costing
  reports: another tenant's records return 404, never appear in lists or totals, and cannot be
  referenced (for example another tenant's machine, order, item or employee on a batch, or their
  branch as a report filter).
- Customer portal (Phase 4): a portal account belongs to one customer, and the API takes that
  customer from the session, never from the request. `apps/api/test/portal-isolation.test.ts`
  signs in as a portal user and tries to read another customer's orders, delivery notes,
  signatures, invoices, complaints, collection requests and reports in the same workspace and in
  another workspace, to raise complaints about another customer's orders or invoices, to request
  collections at another customer's locations, and to call staff endpoints. Every attempt must
  return 404 (or 403 for staff endpoints) and change nothing; staff accounts are refused on portal
  endpoints. Internal complaint notes never reach the portal. Real-time events for portal users
  go only to their customer's room, never the workspace room.

### Authentication and sessions

- Passwords: Argon2id, minimum 10 characters with a letter and a digit. Unknown accounts get a
  dummy hash comparison to keep timing uniform.
- Lockout after `LOGIN_MAX_ATTEMPTS` (5) failures for `LOGIN_LOCKOUT_MINUTES` (15). Admins can
  unlock. Failures and lockouts are audited.
- Access token: HS256 JWT, 15 minutes, held in memory only by the web app (never in
  `localStorage`).
- Refresh token: random, stored hashed, rotated on every use, and sent only as an `HttpOnly`,
  `Secure` (production), `SameSite=Strict` cookie scoped to `/api/v1/auth`. Reuse of a rotated
  token revokes the whole session family and notifies the user (there is a 30-second grace
  window for lost responses).
- CSRF: double-submit token required on the cookie-authenticated endpoints (refresh, logout).
- Sessions re-check the user, role and tenant status on every request. Disabling a user,
  changing a password or resetting it revokes sessions. Workspace idle timeout is configurable.
- Password reset: single-use hashed token, 30-minute expiry, uniform response whether the
  account exists or not. The web app removes the token from the address bar.
- TOTP two-step verification (RFC 6238). The secret is encrypted with AES-256-GCM
  (`ENCRYPTION_KEY`) and code replay is blocked.

### Authorization

- Permissions are `resource.action` keys enforced by the API on every route (`authorize` runs
  before validation, so unauthorised callers learn nothing from validation errors).
- The UI hides what a user cannot do, but this is a convenience only. Tests call every protected
  route with under-privileged tokens (`apps/api/test/permissions.test.ts`).
- Escalation guards: non-owners cannot grant permissions they do not hold, assign roles above
  their own, or modify owners. The owner role is protected and the last owner cannot be removed.
  Users cannot change their own role or disable themselves.
- Branch-restricted users only see and assign their branches, and only see that branch's orders,
  runs and invoices.
- Drivers (`logistics.view_assigned`) only see and operate the runs assigned to them, and can
  only be assigned to runs of a branch they work at.
- `apps/api/test/ops-permissions.test.ts` covers bypass attempts on the Phase 2 routes: a
  receptionist issuing or voiding invoices, an operator reading finance data, an accountant
  creating orders, a QC officer changing prices, a driver opening another driver's run or the
  back office.
- Phase 3 bypass attempts are tested too: an operator creating machines, scheduling maintenance,
  approving inspections or cancelling a running batch; a driver reaching production, inventory or
  costing endpoints; a view-only supervisor editing employees; stock adjustments without
  `inventory.approve`; expense approval without `expenses.approve`; reports without
  `reports.view`/`reports.export`; and branch-restricted managers reaching other branches.
- Employees' hourly cost is returned only to users who can edit employees and is redacted from
  audit diffs. Per-batch costs never include labour, so they reveal no pay rates.
- Plan limits (users, branches) are enforced server-side.

### Input, output and transport

- All bodies, queries and params are validated with Zod. JSON bodies are capped at 1 MB.
- Uploads: the type comes from magic bytes (PNG, JPEG, WebP only), never the file name or the
  client's MIME type. Files are stored outside the web root and served only through
  HMAC-signed, expiring URLs.
- Delivery signatures (PNG, at most 300 KB) and hand-over photos (PNG/JPEG, at most 1 MB) arrive
  as data URLs; the API decodes them, checks the real type from magic bytes and the decoded size,
  and stores them like other uploads. Their links are signed, expire, and are only issued to
  people allowed to see the stop (staff of the workspace, or the portal users of that customer).
- CSV exports neutralise spreadsheet formula injection.
- Helmet security headers and a strict CSP on the API. nginx sends CSP (no inline scripts),
  `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` and `Permissions-Policy` for the SPA.
- CORS allow-list (`CORS_ORIGINS`). Production refuses to start without secrets or with
  `COOKIE_SECURE=false`.
- Rate limits: global (1500 / 5 min / IP), login (30 / 15 min), password reset and sign-up
  (10 / hour).

### Financial and workflow integrity

- Order, invoice, receipt and run numbers come from a per-tenant sequence incremented inside the
  same transaction, so numbers are unique and gap-free even under concurrency.
- Orders use optimistic locking (`version`); concurrent changes get 409 instead of overwriting
  each other. The allowed status moves are enforced by the API, not only by the UI.
- Payment allocation locks the invoice rows (`SELECT … FOR UPDATE`) and refuses to allocate more
  than an invoice's balance or the payment's amount. Payments carry an idempotency key, so a
  retried submission is not recorded twice. Issued invoices are immutable; corrections go through
  void (only without payments) and re-invoicing. Every financial action is audited.
- Field writes that may be retried (run start and finish, stop completion, scans, order status
  moves) accept an `Idempotency-Key` scoped to the tenant and user, so a retried or replayed
  request is applied once. Reusing a key for a different request is refused. Order status moves
  sent from the offline outbox carry the status they were made from and are refused (409) if the
  order has moved on, instead of overwriting the newer state.
- Writes captured offline stay in the device's IndexedDB until the server accepts them or a
  person discards them; they are kept per user and tenant and are only sent for the account that
  made them. Signing out does not delete them (that would lose them); they are sent when the same
  person signs in again. They can include delivery signatures and photos, so a phone holding
  unsynced work should be synced before it is passed to someone else.
- Stock is an append-only ledger: every movement is written inside the business transaction by a
  single function that locks the stock level row, refuses negative stock and stores the running
  balance and weighted average cost. Movements are never edited or deleted; corrections are
  approved adjustments. Purchase orders, batches, expenses and employees use optimistic locking,
  and goods receipts cannot exceed the quantity ordered.
- Costing reports label every figure as measured, calculated, estimated, allocated or missing.
  Missing data is shown as missing and never filled in with a guess.
- Payments are manual records of money received outside LinenFlow. No payment gateway is
  integrated and nothing in the app moves money. PDFs state that they are not fiscal (EFD)
  receipts.

### Logging and audit

- pino structured logs redact authorization headers, cookies, CSRF tokens, passwords, hashes and
  tokens. Request IDs are returned to clients (`X-Request-Id`) and shown in error toasts.
- Security-relevant actions are written to the tenant's audit log with actor, IP, user agent,
  request ID and a redacted field diff. Audit entries cannot be edited or deleted through the
  API.

### Supply chain and runtime

- Lockfile-pinned dependencies (`pnpm install --frozen-lockfile` in CI and Docker).
- Containers run as non-root users (`node` and nginx-unprivileged). The database is not
  published to the host.

## Pre-production checklist

Do not put real customer data on LinenFlow until each item is done and signed off:

- [ ] Independent security review and penetration test of the API and web app
- [ ] `pnpm audit` or an equivalent dependency scan in CI, with a triage process
- [ ] Container image scanning (e.g. Trivy) in CI
- [ ] TLS everywhere (HTTPS proxy in front of `web`, HSTS verified), `COOKIE_SECURE=true`
- [ ] Unique, generated secrets in a secret manager. `ENCRYPTION_KEY` is backed up separately
      from database backups.
- [ ] `SWAGGER_ENABLED=false` on public deployments, unless it is behind authentication
- [ ] Shared rate-limit store (Redis) if more than one API instance runs; the default store is
      per process
- [ ] Database user with least privilege (the compose file already uses a non-root user) and
      encrypted backups tested by restore ([BACKUP_RESTORE.md](./BACKUP_RESTORE.md))
- [ ] Log shipping and alerting (e.g. on `auth.refresh_token_reuse` and `auth.account_locked`)
- [ ] Load test of login, refresh, list, board and report endpoints at the expected peak
- [ ] Data-protection review for Tanzania's Personal Data Protection Act (2022) and the client
      contracts. LinenFlow does not claim compliance on its own.
- [ ] Incident response runbook and contact list
