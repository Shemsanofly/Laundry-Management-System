import type { RunDetailDto } from '@linenflow/shared';
import { describe, expect, it } from 'vitest';
import type { OutboxItem } from '@/features/offline/types';
import { applyOutboxToRun } from './offline-run';

function stop(id: string, sequence: number): RunDetailDto['stops'][number] {
  return {
    id,
    sequence,
    type: 'DELIVERY',
    status: 'PENDING',
    recipientName: null,
    failureReason: null,
    notes: null,
    completedAt: null,
    signedAt: null,
    signatureUrl: null,
    photos: [],
    order: {
      id: `o-${id}`,
      orderNumber: `ORD-${id}`,
      status: 'OUT_FOR_DELIVERY',
      version: 1,
      customer: { id: 'c', code: 'C', name: 'Hotel' },
      location: null,
      items: [],
    },
  } as RunDetailDto['stops'][number];
}

const run = {
  id: 'r1',
  runNumber: 'RUN-1',
  status: 'PLANNED',
  stopCount: 2,
  completedStops: 0,
  startedAt: null,
  completedAt: null,
  stops: [stop('s1', 1), stop('s2', 2)],
} as unknown as RunDetailDto;

let seq = 0;
function queued(partial: Partial<OutboxItem>): OutboxItem {
  seq += 1;
  return {
    id: `k${seq}`,
    seq,
    userId: 'u1',
    tenantId: 't1',
    kind: 'stop.complete',
    method: 'POST',
    url: '/x',
    label: { key: 'k', params: {} },
    entity: { type: 'run', id: 'r1', runId: 'r1' },
    createdAt: '2026-12-06T08:00:00.000Z',
    attempts: 0,
    status: 'pending',
    lastError: null,
    nextAttemptAt: 0,
    ...partial,
  };
}

describe('applyOutboxToRun', () => {
  it('shows unsent start and stop records as done, in order', () => {
    const start = queued({ kind: 'run.start' });
    const done = queued({
      entity: { type: 'run', id: 'r1', runId: 'r1', stopId: 's1' },
      body: { outcome: 'COMPLETED', recipientName: 'Asha', capturedAt: '2026-12-06T08:05:00.000Z' },
    });
    const out = applyOutboxToRun(run, [start, done]);
    expect(out.run.status).toBe('IN_PROGRESS');
    expect(out.run.completedStops).toBe(1);
    expect(out.run.stops[0]).toMatchObject({
      status: 'COMPLETED',
      recipientName: 'Asha',
      completedAt: '2026-12-06T08:05:00.000Z',
    });
    expect(out.run.stops[1]!.status).toBe('PENDING');
    expect(out.stops.get('s1')).toBe(done);
    expect(out.runAction).toBe(start);
    // The server's copy is untouched.
    expect(run.stops[0]!.status).toBe('PENDING');
  });

  it('does not apply refused writes, but reports them', () => {
    const conflict = queued({
      status: 'conflict',
      entity: { type: 'run', id: 'r1', runId: 'r1', stopId: 's2' },
      body: { outcome: 'FAILED', failureReason: 'Closed' },
    });
    const out = applyOutboxToRun(run, [conflict]);
    expect(out.run).toBe(run);
    expect(out.stops.get('s2')).toBe(conflict);
  });

  it('ignores other runs', () => {
    const other = queued({ entity: { type: 'run', id: 'r2', runId: 'r2', stopId: 's1' } });
    expect(applyOutboxToRun(run, [other]).run).toBe(run);
  });
});
