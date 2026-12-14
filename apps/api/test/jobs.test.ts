import { describe, expect, it } from 'vitest';
import { runExclusive } from '../src/lib/jobs.js';
import { prisma } from '../src/lib/prisma.js';

describe('runExclusive', () => {
  it('records runs, skips a run while another holds the lock, and records failures', async () => {
    const name = `test-job-${Date.now()}`;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const first = runExclusive(name, async () => {
      await gate;
      return { done: 1 };
    });
    // Wait until the first run is recorded (it holds the lock from then on).
    for (let i = 0; i < 50 && !(await prisma.jobRun.count({ where: { job: name } })); i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(await runExclusive(name, async () => ({ done: 2 }))).toBe('skipped');
    release();
    expect(await first).toBe('ran');
    expect(await runExclusive(name, async () => Promise.reject(new Error('boom')))).toBe('failed');

    const runs = await prisma.jobRun.findMany({ where: { job: name }, orderBy: { id: 'asc' } });
    expect(runs.map((r) => r.status)).toEqual(['SUCCEEDED', 'FAILED']);
    expect(runs[0]!.stats).toEqual({ done: 1 });
    expect(runs[1]!.error).toBe('boom');
  });
});
