import { ApiError } from '@/lib/api';
import {
  listOutbox,
  recoverInterrupted,
  removeOutboxItem,
  updateOutboxItem,
} from './outbox';
import type { OutboxError, OutboxItem } from './types';

/** Server errors in a row before an item stops retrying on its own. */
export const MAX_SERVER_ATTEMPTS = 6;

export type Outcome =
  | { type: 'retry'; error: OutboxError; countsAttempt: boolean }
  | { type: 'pause'; error: OutboxError }
  | { type: 'conflict'; error: OutboxError };

/** How a failed send is handled. Network errors never use up attempts. */
export function classifyError(err: unknown): Outcome {
  if (err instanceof ApiError) {
    const error = { status: err.status, code: err.code, message: err.message };
    if (err.status === 0) return { type: 'retry', error, countsAttempt: false };
    if (err.status === 401) return { type: 'pause', error };
    if (
      err.status >= 500 ||
      err.status === 408 ||
      err.status === 429 ||
      err.code === 'IDEMPOTENCY_IN_PROGRESS'
    ) {
      return { type: 'retry', error, countsAttempt: true };
    }
    return { type: 'conflict', error };
  }
  const message = err instanceof Error ? err.message : String(err);
  return { type: 'retry', error: { status: 0, code: 'UNKNOWN', message }, countsAttempt: true };
}

/** 5 s, 10 s, 20 s … capped at 5 minutes. */
export function backoffMs(attempt: number): number {
  return Math.min(5_000 * 2 ** Math.max(0, attempt - 1), 300_000);
}

export interface SyncState {
  running: boolean;
  /** Set while the session needs signing in again; cleared when the user changes. */
  paused: 'auth' | null;
  lastSyncAt: number | null;
}

export interface SyncEngineOptions {
  send: (item: OutboxItem) => Promise<unknown>;
  /** Runs before the item is removed, so the screens never show a gap. */
  onSynced?: (item: OutboxItem, result: unknown) => void | Promise<void>;
  onConflict?: (item: OutboxItem) => void;
  now?: () => number;
}

/**
 * Sends queued writes in the order they were made. A write that cannot reach the server stops
 * the queue (later writes may depend on it); a write the server refuses is set aside as a
 * conflict and the queue moves on. Nothing is ever dropped without a person deciding to.
 */
export class SyncEngine {
  private user: { id: string; tenantId: string } | null = null;
  private draining: Promise<void> | null = null;
  private again = false;
  private state: SyncState = { running: false, paused: null, lastSyncAt: null };
  private readonly stateListeners = new Set<() => void>();
  private readonly now: () => number;

  constructor(private readonly options: SyncEngineOptions) {
    this.now = options.now ?? Date.now;
  }

  getState(): SyncState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  private setState(patch: Partial<SyncState>) {
    this.state = { ...this.state, ...patch };
    this.stateListeners.forEach((l) => l());
  }

  /** Called on every session change: a fresh session also resumes a queue paused by a 401. */
  setUser(user: { id: string; tenantId: string } | null) {
    this.user = user;
    if (this.state.paused) this.setState({ paused: null });
  }

  /** Sends what is due. `force` ignores retry delays (the person pressed "Sync now"). */
  drain(force = false): Promise<void> {
    if (this.draining) {
      this.again = this.again || force;
      return this.draining;
    }
    const run = async () => {
      this.setState({ running: true });
      try {
        await withDeviceLock(() => this.drainOnce(force));
      } finally {
        this.setState({ running: false });
      }
    };
    this.draining = run().finally(() => {
      this.draining = null;
      if (this.again) {
        this.again = false;
        void this.drain(true);
      }
    });
    return this.draining;
  }

  private async drainOnce(force: boolean) {
    const user = this.user;
    if (!user || this.state.paused) return;
    await recoverInterrupted();
    const items = (await listOutbox()).filter(
      (i) => i.userId === user.id && i.tenantId === user.tenantId,
    );
    for (const item of items) {
      if (this.user?.id !== user.id) return;
      if (item.status === 'conflict' || item.status === 'failed') continue;
      if (!force && item.nextAttemptAt > this.now()) return;

      await updateOutboxItem(item.id, { status: 'syncing' });
      let result: unknown;
      try {
        result = await this.options.send(item);
      } catch (err) {
        const outcome = classifyError(err);
        if (outcome.type === 'conflict') {
          await updateOutboxItem(item.id, {
            status: 'conflict',
            lastError: outcome.error,
            attempts: item.attempts + 1,
          });
          this.options.onConflict?.(item);
          continue;
        }
        if (outcome.type === 'pause') {
          await updateOutboxItem(item.id, { status: 'pending', lastError: outcome.error });
          this.setState({ paused: 'auth' });
          return;
        }
        const attempts = outcome.countsAttempt ? item.attempts + 1 : item.attempts;
        const giveUp = outcome.countsAttempt && attempts >= MAX_SERVER_ATTEMPTS;
        await updateOutboxItem(item.id, {
          status: giveUp ? 'failed' : 'pending',
          attempts,
          lastError: outcome.error,
          nextAttemptAt: this.now() + backoffMs(Math.max(1, attempts)),
        });
        if (giveUp) continue;
        return;
      }
      await this.options.onSynced?.(item, result);
      await removeOutboxItem(item.id);
      this.setState({ lastSyncAt: this.now() });
    }
  }
}

/** One tab drains at a time; the others skip (the idempotency key covers any overlap). */
async function withDeviceLock(fn: () => Promise<void>): Promise<void> {
  if (typeof navigator === 'undefined' || !('locks' in navigator) || !navigator.locks) return fn();
  await navigator.locks.request('linenflow-outbox-drain', { ifAvailable: true }, async (lock) => {
    if (lock) await fn();
  });
}

