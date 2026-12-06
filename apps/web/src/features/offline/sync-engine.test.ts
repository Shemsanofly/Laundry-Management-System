import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { resetOfflineDbForTests } from './db';
import { enqueue, getOutboxItem, listOutbox, requeueOutboxItem, updateOutboxItem } from './outbox';
import { backoffMs, classifyError, MAX_SERVER_ATTEMPTS, SyncEngine } from './sync-engine';
import type { NewOutboxItem, OutboxItem } from './types';

const me = { userId: 'u1', tenantId: 't1' };

function item(n: number, extra: Partial<NewOutboxItem> = {}): NewOutboxItem {
  return {
    kind: 'stop.complete',
    method: 'POST',
    url: `/runs/r1/stops/s${n}/complete`,
    body: { outcome: 'COMPLETED', n },
    label: { key: 'offline.kind.delivery', params: { customer: `C${n}` } },
    entity: { type: 'run', id: 'r1', runId: 'r1', stopId: `s${n}` },
    ...extra,
  };
}

const network = () => new ApiError(0, 'NETWORK_ERROR', 'offline');
const http = (status: number, code = 'X') => new ApiError(status, code, `failed ${status}`);

function engine(send: (i: OutboxItem) => Promise<unknown>, now = () => 1_000_000) {
  const onSynced = vi.fn();
  const e = new SyncEngine({ send, onSynced, now });
  e.setUser({ id: me.userId, tenantId: me.tenantId });
  return { e, onSynced };
}

beforeEach(async () => {
  await resetOfflineDbForTests();
  // A fresh, empty IndexedDB for every test.
  globalThis.indexedDB = new IDBFactory();
});
afterEach(() => vi.restoreAllMocks());

describe('outbox store', () => {
  it('keeps items in the order they were saved, with their idempotency key', async () => {
    const a = await enqueue(me, item(1, { id: 'key-aaaaaaaa' }));
    const b = await enqueue(me, item(2));
    const c = await enqueue(me, item(3));
    expect(a.id).toBe('key-aaaaaaaa');
    expect(b.id).toMatch(/^[0-9a-f-]{36}$/);
    expect([a.seq, b.seq, c.seq]).toEqual([1, 2, 3]);
    expect((await listOutbox()).map((i) => i.id)).toEqual([a.id, b.id, c.id]);
    expect(a).toMatchObject({ status: 'pending', attempts: 0, userId: 'u1', tenantId: 't1' });
  });

  it('a retried conflict gets a new key; a failed item keeps its key', async () => {
    const a = await enqueue(me, item(1));
    const b = await enqueue(me, item(2));
    await updateOutboxItem(a.id, {
      status: 'conflict',
      lastError: { status: 409, code: 'STOP_DONE', message: 'x' },
    });
    await updateOutboxItem(b.id, { status: 'failed', attempts: 6 });
    await requeueOutboxItem(a.id);
    await requeueOutboxItem(b.id);
    const items = await listOutbox();
    expect(items.map((i) => i.seq)).toEqual([1, 2]);
    expect(items[0]!.id).not.toBe(a.id);
    expect(items[0]).toMatchObject({ status: 'pending', attempts: 0, body: a.body });
    expect(items[1]).toMatchObject({ id: b.id, status: 'pending', attempts: 0 });
  });
});

describe('sync engine', () => {
  it('sends in FIFO order with the idempotency key and removes what synced', async () => {
    const sent: string[] = [];
    const a = await enqueue(me, item(1));
    const b = await enqueue(me, item(2));
    const { e, onSynced } = engine(async (i) => {
      sent.push(i.id);
      // Still in the outbox while it is sent (the screens never lose it).
      expect(await getOutboxItem(i.id)).toMatchObject({ status: 'syncing' });
      return { ok: i.id };
    });
    await e.drain();
    expect(sent).toEqual([a.id, b.id]);
    expect(onSynced).toHaveBeenCalledTimes(2);
    expect(onSynced.mock.calls[0]![1]).toEqual({ ok: a.id });
    expect(await listOutbox()).toEqual([]);
    expect(e.getState().lastSyncAt).toBe(1_000_000);
  });

  it('a network error keeps the item, uses no attempt and holds back later items', async () => {
    const a = await enqueue(me, item(1));
    const b = await enqueue(me, item(2));
    const now = 1_000_000;
    const send = vi.fn().mockRejectedValue(network());
    const { e } = engine(send, () => now);
    await e.drain();
    expect(send).toHaveBeenCalledTimes(1);
    expect(await getOutboxItem(a.id)).toMatchObject({
      status: 'pending',
      attempts: 0,
      lastError: { status: 0, code: 'NETWORK_ERROR' },
      nextAttemptAt: now + backoffMs(1),
    });
    expect(await getOutboxItem(b.id)).toMatchObject({ status: 'pending' });

    // Not due yet: nothing is sent; "Sync now" (force) sends at once.
    await e.drain();
    expect(send).toHaveBeenCalledTimes(1);
    send.mockResolvedValue({});
    await e.drain(true);
    expect(send).toHaveBeenCalledTimes(3);
    expect(await listOutbox()).toEqual([]);
  });

  it('a refused write becomes a conflict with the reason and the queue moves on', async () => {
    const a = await enqueue(me, item(1));
    const b = await enqueue(me, item(2));
    const onConflict = vi.fn();
    const e = new SyncEngine({
      send: (i) => (i.id === a.id ? Promise.reject(http(409, 'STOP_DONE')) : Promise.resolve({})),
      onConflict,
    });
    e.setUser({ id: 'u1', tenantId: 't1' });
    await e.drain();
    const items = await listOutbox();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: a.id,
      status: 'conflict',
      attempts: 1,
      lastError: { status: 409, code: 'STOP_DONE', message: 'failed 409' },
    });
    expect(await getOutboxItem(b.id)).toBeUndefined();
    expect(onConflict).toHaveBeenCalledOnce();

    // Conflicts are kept until a person acts: later drains leave them alone.
    const send = vi.fn();
    const again = engine(send).e;
    await again.drain(true);
    expect(send).not.toHaveBeenCalled();
    expect(await getOutboxItem(a.id)).toMatchObject({ status: 'conflict' });
  });

  it('a 401 pauses the queue until the session changes', async () => {
    const a = await enqueue(me, item(1));
    await enqueue(me, item(2));
    const send = vi.fn().mockRejectedValueOnce(http(401, 'TOKEN_INVALID'));
    const { e } = engine(send);
    await e.drain();
    expect(e.getState().paused).toBe('auth');
    expect(await getOutboxItem(a.id)).toMatchObject({ status: 'pending', attempts: 0 });
    await e.drain(true);
    expect(send).toHaveBeenCalledTimes(1);

    send.mockResolvedValue({});
    e.setUser({ id: 'u1', tenantId: 't1' });
    expect(e.getState().paused).toBeNull();
    await e.drain(true);
    expect(await listOutbox()).toEqual([]);
  });

  it('server errors retry with backoff, then stop retrying on their own', async () => {
    const a = await enqueue(me, item(1));
    const b = await enqueue(me, item(2));
    const send = vi.fn((i: OutboxItem) =>
      i.id === a.id ? Promise.reject(http(503, 'UNAVAILABLE')) : Promise.resolve({}),
    );
    const { e } = engine(send);
    for (let n = 1; n < MAX_SERVER_ATTEMPTS; n++) {
      await e.drain(true);
      expect(await getOutboxItem(a.id)).toMatchObject({ status: 'pending', attempts: n });
      expect(await getOutboxItem(b.id)).toBeDefined(); // held back behind a
    }
    await e.drain(true);
    expect(await getOutboxItem(a.id)).toMatchObject({
      status: 'failed',
      attempts: MAX_SERVER_ATTEMPTS,
    });
    expect(await getOutboxItem(b.id)).toBeUndefined();
  });

  it('sends only the signed-in person’s items', async () => {
    await enqueue({ userId: 'u2', tenantId: 't1' }, item(1));
    await enqueue({ userId: 'u1', tenantId: 't2' }, item(2));
    const mine = await enqueue(me, item(3));
    const send = vi.fn().mockResolvedValue({});
    await engine(send).e.drain();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0].id).toBe(mine.id);
    expect(await listOutbox()).toHaveLength(2);

    const signedOut = new SyncEngine({ send });
    await signedOut.drain(true);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('items left syncing by a closed tab are sent again with the same key', async () => {
    const a = await enqueue(me, item(1));
    await updateOutboxItem(a.id, { status: 'syncing' });
    const send = vi.fn().mockResolvedValue({});
    await engine(send).e.drain();
    expect(send.mock.calls[0]![0].id).toBe(a.id);
  });

  it('concurrent drains share one run', async () => {
    await enqueue(me, item(1));
    const send = vi.fn().mockResolvedValue({});
    const { e } = engine(send);
    await Promise.all([e.drain(), e.drain(), e.drain()]);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('classifyError', () => {
  it.each([
    [network(), 'retry', false],
    [http(500), 'retry', true],
    [http(429), 'retry', true],
    [http(409, 'IDEMPOTENCY_IN_PROGRESS'), 'retry', true],
    [http(401), 'pause', undefined],
    [http(409, 'ORDER_STATE_CONFLICT'), 'conflict', undefined],
    [http(422, 'VALIDATION_ERROR'), 'conflict', undefined],
    [http(403, 'FORBIDDEN'), 'conflict', undefined],
    [new Error('boom'), 'retry', true],
  ])('%s → %s', (err, type, counts) => {
    const outcome = classifyError(err);
    expect(outcome.type).toBe(type);
    if (outcome.type === 'retry') expect(outcome.countsAttempt).toBe(counts);
  });

  it('backs off exponentially up to five minutes', () => {
    expect([1, 2, 3].map(backoffMs)).toEqual([5_000, 10_000, 20_000]);
    expect(backoffMs(20)).toBe(300_000);
  });
});
