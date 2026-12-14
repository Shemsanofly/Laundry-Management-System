import express from 'express';
import { rateLimit, type Options } from 'express-rate-limit';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { PostgresRateLimitStore, purgeRateLimitCounters } from '../src/lib/rate-limit-store.js';

function store(prefix: string, windowMs = 60_000): PostgresRateLimitStore {
  const s = new PostgresRateLimitStore(prefix);
  s.init({ windowMs } as Options);
  return s;
}

afterEach(async () => {
  await prisma.$executeRaw`DELETE FROM "RateLimitCounter" WHERE "key" LIKE 'test-%'`;
});

describe('PostgresRateLimitStore', () => {
  it('counts hits from several instances in one shared window', async () => {
    // Two stores with the same prefix stand for the same limiter in two API processes.
    const a = store('test-shared');
    const b = store('test-shared');
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => (i % 2 ? a : b).increment('10.0.0.1')),
    );
    const hits = results.map((r) => r.totalHits).sort((x, y) => x - y);
    expect(hits).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    // Every hit reports the same window end.
    expect(new Set(results.map((r) => r.resetTime?.getTime())).size).toBe(1);
    expect((await b.get('10.0.0.1'))?.totalHits).toBe(20);
  });

  it('keeps limiters and clients apart', async () => {
    const login = store('test-login');
    const global = store('test-global');
    await login.increment('10.0.0.1');
    await login.increment('10.0.0.1');
    await global.increment('10.0.0.1');
    await login.increment('10.0.0.2');
    expect((await login.get('10.0.0.1'))?.totalHits).toBe(2);
    expect((await global.get('10.0.0.1'))?.totalHits).toBe(1);
    expect((await login.get('10.0.0.2'))?.totalHits).toBe(1);
  });

  it('starts a new window once the old one has ended', async () => {
    const s = store('test-window', 60_000);
    await s.increment('k');
    await s.increment('k');
    await prisma.$executeRaw`
      UPDATE "RateLimitCounter" SET "resetAt" = now() - interval '1 second'
      WHERE "key" = 'test-window:k'`;
    expect(await s.get('k')).toBeUndefined();
    const next = await s.increment('k');
    expect(next.totalHits).toBe(1);
    expect(next.resetTime!.getTime()).toBeGreaterThan(Date.now() + 50_000);
  });

  it('decrements, resets and purges', async () => {
    const s = store('test-ops');
    await s.increment('k');
    await s.increment('k');
    await s.decrement('k');
    expect((await s.get('k'))?.totalHits).toBe(1);
    await s.resetKey('k');
    expect(await s.get('k')).toBeUndefined();

    await s.increment('old');
    await prisma.$executeRaw`
      UPDATE "RateLimitCounter" SET "resetAt" = now() - interval '2 hours'
      WHERE "key" = 'test-ops:old'`;
    expect(await purgeRateLimitCounters()).toBeGreaterThanOrEqual(1);
    const left = await prisma.rateLimitCounter.count({ where: { key: 'test-ops:old' } });
    expect(left).toBe(0);
  });

  it('answers 429 through express-rate-limit once the shared limit is reached', async () => {
    // Two "instances" of the same limiter, each with its own store object.
    const makeApp = () => {
      const app = express();
      app.use(
        rateLimit({
          windowMs: 60_000,
          limit: 3,
          store: new PostgresRateLimitStore('test-http'),
          standardHeaders: 'draft-8',
          legacyHeaders: false,
        }),
      );
      app.get('/', (_req, res) => {
        res.json({ ok: true });
      });
      return app;
    };
    const one = makeApp();
    const two = makeApp();
    expect((await request(one).get('/')).status).toBe(200);
    expect((await request(two).get('/')).status).toBe(200);
    expect((await request(one).get('/')).status).toBe(200);
    expect((await request(two).get('/')).status).toBe(429);
  });
});
