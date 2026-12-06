/** Writes a field worker can make without a connection. */
export const OUTBOX_KINDS = [
  'stop.complete',
  'run.start',
  'run.finish',
  'scan',
  'order.transition',
] as const;
export type OutboxKind = (typeof OUTBOX_KINDS)[number];

/**
 * - `pending`: waiting to be sent (offline, or retrying after a server error).
 * - `syncing`: being sent right now.
 * - `conflict`: the server refused it (e.g. someone else already recorded the stop); kept until a
 *   person decides to retry or discard it.
 * - `failed`: the server kept failing; no more automatic retries until a person retries it.
 */
export type OutboxStatus = 'pending' | 'syncing' | 'conflict' | 'failed';

export interface OutboxError {
  status: number;
  code: string;
  message: string;
}

export interface OutboxItem {
  /** Also the `Idempotency-Key`: a replay after a lost response is applied only once. */
  id: string;
  /** FIFO position. */
  seq: number;
  /** Items are only sent with the session of the person who saved them. */
  userId: string;
  tenantId: string;
  kind: OutboxKind;
  method: 'POST' | 'PATCH' | 'DELETE';
  /** API path below /api/v1. */
  url: string;
  body?: unknown;
  /** Translation key and values describing the item to people (Sync center, toasts). */
  label: { key: string; params: Record<string, string | number> };
  /** What the write is about; `label` is a scanned code (no page of its own). */
  entity: {
    type: 'run' | 'order' | 'batch' | 'label';
    id: string;
    runId?: string;
    stopId?: string;
  };
  createdAt: string;
  attempts: number;
  status: OutboxStatus;
  lastError: OutboxError | null;
  /** Epoch ms before which the engine does not retry automatically. */
  nextAttemptAt: number;
}

export type NewOutboxItem = Pick<
  OutboxItem,
  'kind' | 'method' | 'url' | 'body' | 'label' | 'entity'
> & { id?: string };
