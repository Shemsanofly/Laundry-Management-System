import { offlineDb } from './db';
import type { NewOutboxItem, OutboxItem } from './types';

/**
 * Outbox store. Every change is announced to this tab's listeners and, through a
 * BroadcastChannel, to the app's other tabs, so counters and lists stay current everywhere.
 */

const listeners = new Set<() => void>();
const channel =
  typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('linenflow-outbox') : null;
channel?.addEventListener('message', () => listeners.forEach((l) => l()));
// Node's implementation (tests) would otherwise keep the process alive.
(channel as unknown as { unref?: () => void } | null)?.unref?.();

export function onOutboxChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function changed() {
  listeners.forEach((l) => l());
  channel?.postMessage('changed');
}

export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

export async function enqueue(
  owner: { userId: string; tenantId: string },
  input: NewOutboxItem,
): Promise<OutboxItem> {
  const db = await offlineDb();
  const tx = db.transaction('outbox', 'readwrite');
  const last = await tx.store.index('by-seq').openCursor(null, 'prev');
  const item: OutboxItem = {
    ...input,
    id: input.id ?? newIdempotencyKey(),
    seq: (last?.value.seq ?? 0) + 1,
    userId: owner.userId,
    tenantId: owner.tenantId,
    createdAt: new Date().toISOString(),
    attempts: 0,
    status: 'pending',
    lastError: null,
    nextAttemptAt: 0,
  };
  await tx.store.put(item);
  await tx.done;
  changed();
  return item;
}

/** All items on this device in FIFO order. */
export async function listOutbox(): Promise<OutboxItem[]> {
  const db = await offlineDb();
  return db.getAllFromIndex('outbox', 'by-seq');
}

export async function getOutboxItem(id: string): Promise<OutboxItem | undefined> {
  return (await offlineDb()).get('outbox', id);
}

export async function updateOutboxItem(
  id: string,
  patch: Partial<Omit<OutboxItem, 'id' | 'seq' | 'userId' | 'tenantId'>>,
): Promise<OutboxItem | undefined> {
  const db = await offlineDb();
  const tx = db.transaction('outbox', 'readwrite');
  const current = await tx.store.get(id);
  if (!current) {
    await tx.done;
    return undefined;
  }
  const next = { ...current, ...patch };
  await tx.store.put(next);
  await tx.done;
  changed();
  return next;
}

/** Removes an item. Callers other than the sync engine must have the person's confirmation. */
export async function removeOutboxItem(id: string): Promise<void> {
  await (await offlineDb()).delete('outbox', id);
  changed();
}

/**
 * Sends a set-aside item again. The server remembers its answer to a refused request under the
 * old key, so a conflict gets a fresh key (the refused request changed nothing); a failed item
 * keeps its key, because the server may have applied it before failing to answer.
 */
export async function requeueOutboxItem(id: string): Promise<void> {
  const db = await offlineDb();
  const tx = db.transaction('outbox', 'readwrite');
  const current = await tx.store.get(id);
  if (current) {
    const base = { ...current, status: 'pending' as const, attempts: 0, nextAttemptAt: 0 };
    if (current.status === 'conflict') {
      await tx.store.delete(id);
      await tx.store.put({ ...base, id: newIdempotencyKey(), lastError: current.lastError });
    } else {
      await tx.store.put(base);
    }
  }
  await tx.done;
  changed();
}

/** Items left `syncing` by a closed tab go back to the queue. */
export async function recoverInterrupted(): Promise<void> {
  const items = await listOutbox();
  const stuck = items.filter((i) => i.status === 'syncing');
  if (!stuck.length) return;
  const db = await offlineDb();
  const tx = db.transaction('outbox', 'readwrite');
  for (const item of stuck) await tx.store.put({ ...item, status: 'pending' });
  await tx.done;
  changed();
}
