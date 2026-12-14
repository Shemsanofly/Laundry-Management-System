/**
 * LOAD TEST. Signs in as the owners of the load-test workspaces (load/seed-volume.ts) and sends
 * a mix of the heaviest read requests with N concurrent virtual users for D seconds, then prints
 * latency percentiles and error counts per endpoint and writes them to a JSON file.
 *
 *   pnpm --filter @linenflow/api exec tsx load/run.ts --base http://127.0.0.1:4100 \
 *     --tenants 10 --concurrency 50 --duration 60 --out load-results.json
 *
 * Run the API with RATE_LIMIT_ENABLED=false for this: all virtual users share one client
 * address, so the per-address limits would otherwise answer 429 (they are not what is measured).
 */
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { LOAD_PASSWORD_VALUE } from './password.js';

const { values } = parseArgs({
  options: {
    base: { type: 'string', default: 'http://127.0.0.1:4000' },
    tenants: { type: 'string', default: '10' },
    concurrency: { type: 'string', default: '50' },
    duration: { type: 'string', default: '60' },
    out: { type: 'string' },
  },
});
const BASE = `${values.base}/api/v1`;
const CONCURRENCY = Number(values.concurrency);
const DURATION_MS = Number(values.duration) * 1000;

const today = new Date().toISOString().slice(0, 10);
const yearAgo = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
const monthAgo = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);

/** Weighted mix: list pages dominate, reports are rarer and heavier. */
const SCENARIOS: { name: string; path: () => string; weight: number }[] = [
  { name: 'auth/me', path: () => '/auth/me', weight: 10 },
  { name: 'orders list', path: () => '/orders?page=1&pageSize=25', weight: 20 },
  {
    name: 'orders page 40',
    path: () => '/orders?page=40&pageSize=25',
    weight: 4,
  },
  { name: 'orders search', path: () => `/orders?search=LD-0${rand(10, 99)}`, weight: 8 },
  { name: 'orders board', path: () => '/orders/board', weight: 6 },
  { name: 'order detail', path: () => '/orders/{order}', weight: 10 },
  { name: 'customers search', path: () => `/customers?search=hotel%200${rand(10, 99)}`, weight: 8 },
  { name: 'invoices list', path: () => '/invoices?page=1&pageSize=25', weight: 8 },
  { name: 'dashboard', path: () => '/dashboard', weight: 8 },
  { name: 'global search', path: () => `/search?q=LD-00${rand(10, 99)}`, weight: 5 },
  { name: 'audit log', path: () => '/audit-logs?page=1&pageSize=50', weight: 3 },
  {
    name: 'sales report (30 d)',
    path: () => `/reports/sales?from=${monthAgo}&to=${today}`,
    weight: 3,
  },
  {
    name: 'sales report (1 y)',
    path: () => `/reports/sales?from=${yearAgo}&to=${today}`,
    weight: 1,
  },
  { name: 'aging report', path: () => '/reports/aging', weight: 2 },
];

function rand(min: number, max: number) {
  return min + Math.floor(Math.random() * (max - min + 1));
}

const totalWeight = SCENARIOS.reduce((s, x) => s + x.weight, 0);
function pickScenario() {
  let r = Math.random() * totalWeight;
  for (const s of SCENARIOS) if ((r -= s.weight) < 0) return s;
  return SCENARIOS[0]!;
}

interface Session {
  token: string;
  orderIds: string[];
}

async function signIn(n: number): Promise<Session> {
  const slug = `load-${String(n).padStart(3, '0')}`;
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      workspace: slug,
      email: `owner@${slug}.test`,
      password: LOAD_PASSWORD_VALUE,
    }),
  });
  if (!res.ok) throw new Error(`sign-in to ${slug} failed: ${res.status}`);
  const { accessToken } = (await res.json()) as { accessToken: string };
  const list = await fetch(`${BASE}/orders?page=1&pageSize=100`, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  const body = (await list.json()) as { data: { id: string }[] };
  return { token: accessToken, orderIds: body.data.map((o) => o.id) };
}

function percentile(sorted: number[], p: number) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
}

async function main() {
  const sessions: Session[] = [];
  for (let n = 1; n <= Number(values.tenants); n++) sessions.push(await signIn(n));
  console.log(
    `Signed in to ${sessions.length} workspaces; ${CONCURRENCY} users for ${DURATION_MS / 1000}s…`,
  );

  const timings = new Map<string, number[]>();
  const errors = new Map<string, Record<string, number>>();
  const end = Date.now() + DURATION_MS;
  let requests = 0;

  async function user(i: number) {
    const s = sessions[i % sessions.length]!;
    while (Date.now() < end) {
      const sc = pickScenario();
      const path = sc
        .path()
        .replace('{order}', s.orderIds[rand(0, s.orderIds.length - 1)] ?? 'none');
      const t0 = performance.now();
      let status = 0;
      try {
        const res = await fetch(`${BASE}${path}`, {
          headers: { authorization: `Bearer ${s.token}` },
        });
        await res.arrayBuffer();
        status = res.status;
      } catch {
        status = -1;
      }
      const ms = performance.now() - t0;
      requests++;
      if (status >= 200 && status < 300) {
        (timings.get(sc.name) ?? timings.set(sc.name, []).get(sc.name)!).push(ms);
      } else {
        const e = errors.get(sc.name) ?? errors.set(sc.name, {}).get(sc.name)!;
        e[status] = (e[status] ?? 0) + 1;
      }
    }
  }
  const started = Date.now();
  await Promise.all(Array.from({ length: CONCURRENCY }, (_, i) => user(i)));
  const seconds = (Date.now() - started) / 1000;

  const rows = SCENARIOS.map((sc) => {
    const t = (timings.get(sc.name) ?? []).sort((a, b) => a - b);
    return {
      endpoint: sc.name,
      ok: t.length,
      errors: errors.get(sc.name) ?? {},
      p50: Math.round(percentile(t, 50)),
      p95: Math.round(percentile(t, 95)),
      p99: Math.round(percentile(t, 99)),
      max: Math.round(t[t.length - 1] ?? 0),
    };
  });
  const all = [...timings.values()].flat().sort((a, b) => a - b);
  const summary = {
    at: new Date().toISOString(),
    concurrency: CONCURRENCY,
    seconds: Math.round(seconds),
    requests,
    requestsPerSecond: Math.round(requests / seconds),
    p50: Math.round(percentile(all, 50)),
    p95: Math.round(percentile(all, 95)),
    p99: Math.round(percentile(all, 99)),
    errors: rows.reduce((s, r) => s + Object.values(r.errors).reduce((a, b) => a + b, 0), 0),
  };
  console.table(rows.map((r) => ({ ...r, errors: JSON.stringify(r.errors) })));
  console.log(summary);
  if (values.out) writeFileSync(values.out, JSON.stringify({ summary, endpoints: rows }, null, 2));
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
