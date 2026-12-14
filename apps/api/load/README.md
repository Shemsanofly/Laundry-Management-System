# Load testing

These two scripts measure how the API behaves with production-like data volume. They are not part of
the test suite and never run against a real database.

| Script           | What it does                                                                                                                                                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `seed-volume.ts` | Fills a throw-away database with synthetic workspaces ("Load Hotel 0042"), customers, orders with items, invoices, payments and audit rows. It refuses to run unless the database name ends in `_load`.      |
| `run.ts`         | Signs in as each load workspace's owner and sends a weighted mix of the heaviest read requests from N concurrent virtual users for D seconds. It prints p50/p95/p99 latency and errors per endpoint as JSON. |

The owners' password is in `password.ts`. It only exists in `_load` databases.

## Procedure

1. Create and migrate a dedicated database:

   ```bash
   sudo -u postgres psql -c "create database linenflow_load owner linenflow"
   ```

   ```bash
   DATABASE_URL=postgresql://linenflow:linenflow@127.0.0.1:5432/linenflow_load pnpm --filter @linenflow/api exec prisma migrate deploy
   ```

2. Seed the volume. 10 workspaces × 20 000 orders takes a few minutes:

   ```bash
   DATABASE_URL=postgresql://linenflow:linenflow@127.0.0.1:5432/linenflow_load pnpm --filter @linenflow/api exec tsx load/seed-volume.ts --tenants 10 --orders 20000 --customers 300 --audit 30000
   ```

3. Build the API and start it in production mode against that database. Turn the rate limits off,
   because every virtual user shares one client address:

   ```bash
   pnpm --filter @linenflow/shared build && pnpm --filter @linenflow/api build
   ```

   ```bash
   cd apps/api && NODE_ENV=production PORT=4100 RATE_LIMIT_ENABLED=false DATABASE_URL=postgresql://linenflow:linenflow@127.0.0.1:5432/linenflow_load node dist/server.js
   ```

   The other production variables (`JWT_ACCESS_SECRET`, `CORS_ORIGINS` and so on) must be set as in
   `.env.example`. Use throw-away values.

4. Run the load from another shell:

   ```bash
   pnpm --filter @linenflow/api exec tsx load/run.ts --base http://127.0.0.1:4100 --tenants 10 --concurrency 20 --duration 45 --out load-results.json
   ```

5. Drop the database when finished:

   ```bash
   sudo -u postgres psql -c "drop database linenflow_load"
   ```

## Reading the results

- Run the load generator on a different machine from the API when you can. When both share the
  CPU, the figures are pessimistic.
- `errors` must be 0. A 429 means the rate limits were still on. A 5xx means a real failure: look in
  the API log.
- Compare p95 per endpoint between runs rather than the totals. The mix is weighted, so a slow
  report hides behind many fast list pages.
- The results of the runs made during development are recorded in
  [docs/DEPLOYMENT.md](../../../docs/DEPLOYMENT.md#capacity-and-load-test-results).
