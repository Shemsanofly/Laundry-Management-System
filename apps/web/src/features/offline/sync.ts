import type { RunDetailDto } from '@linenflow/shared';
import { toast } from 'sonner';
import { invalidateOperations, opsKeys } from '@/features/ops/queries';
import i18n from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { queryClient } from '@/lib/query-client';
import { enqueue, listOutbox } from './outbox';
import { SyncEngine } from './sync-engine';
import type { NewOutboxItem, OutboxItem } from './types';

function send(item: OutboxItem) {
  return api<unknown>(item.url, {
    method: item.method,
    body: item.body,
    headers: { 'Idempotency-Key': item.id },
  });
}

function refreshAfter(item: OutboxItem, result: unknown) {
  if (item.entity.runId && result && typeof result === 'object' && 'stops' in result) {
    queryClient.setQueryData(opsKeys.run(item.entity.runId), result as RunDetailDto);
  }
  if (item.kind === 'scan' || item.kind === 'order.transition')
    void queryClient.invalidateQueries({ queryKey: ['scan'] });
  invalidateOperations(queryClient);
}

/** The app's one sync engine (started by <OfflineSync /> in the signed-in shell). */
export const syncEngine = new SyncEngine({
  send,
  onSynced: refreshAfter,
  onConflict: (item) =>
    toast.warning(i18n.t('offline.toast.conflict'), {
      description: i18n.t(item.label.key, item.label.params),
      action: {
        label: i18n.t('offline.toast.review'),
        onClick: () => void import('@/router').then((m) => m.router.navigate('/sync')),
      },
    }),
});

export type FieldActionResult<T> = { queued: false; data: T } | { queued: true; item: OutboxItem };

/**
 * Makes a field write that must not be lost. Sent at once when the device is online and nothing
 * older is waiting; otherwise (or when the request cannot reach the server) it is saved on this
 * device and sent later with the same idempotency key, so a write whose answer was lost is
 * applied only once. Errors the server returns while online are thrown as usual.
 */
export async function submitFieldAction<T>(
  owner: { userId: string; tenantId: string },
  input: NewOutboxItem,
): Promise<FieldActionResult<T>> {
  const id = input.id ?? crypto.randomUUID();
  const waiting = (await listOutbox()).some(
    (i) => i.userId === owner.userId && (i.status === 'pending' || i.status === 'syncing'),
  );
  if (navigator.onLine && !waiting) {
    try {
      const data = await api<T>(input.url, {
        method: input.method,
        body: input.body,
        headers: { 'Idempotency-Key': id },
      });
      return { queued: false, data };
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 0)) throw err;
    }
  }
  const item = await enqueue(owner, { ...input, id });
  if (navigator.onLine) void syncEngine.drain();
  return { queued: true, item };
}
