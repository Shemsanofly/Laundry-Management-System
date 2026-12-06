import type { RunDetailDto, StopCompleteInput } from '@linenflow/shared';
import type { OutboxItem, OutboxStatus } from '@/features/offline/types';

export interface RunOverlay {
  run: RunDetailDto;
  /** Stops recorded on this device and not yet on the server. */
  stops: Map<string, OutboxItem>;
  /** A start or finish of the run waiting to sync. */
  runAction: OutboxItem | null;
}

const SHOWN: OutboxStatus[] = ['pending', 'syncing', 'failed'];

/**
 * The run as the driver left it: the server's copy with this device's unsent writes applied in
 * order. Writes the server refused (conflicts) are not applied; the screen flags them instead.
 */
export function applyOutboxToRun(run: RunDetailDto, items: OutboxItem[]): RunOverlay {
  const stops = new Map<string, OutboxItem>();
  let runAction: OutboxItem | null = null;
  let next: RunDetailDto = run;
  for (const item of items) {
    if (item.entity.runId !== run.id) continue;
    if (item.kind === 'stop.complete' && item.entity.stopId) stops.set(item.entity.stopId, item);
    if (item.kind === 'run.start' || item.kind === 'run.finish') runAction = item;
    if (!SHOWN.includes(item.status)) continue;

    if (item.kind === 'run.start' && next.status === 'PLANNED') {
      next = { ...next, status: 'IN_PROGRESS', startedAt: item.createdAt };
    } else if (item.kind === 'run.finish' && next.status === 'IN_PROGRESS') {
      next = { ...next, status: 'COMPLETED', completedAt: item.createdAt };
    } else if (item.kind === 'stop.complete') {
      const body = item.body as StopCompleteInput;
      next = {
        ...next,
        stops: next.stops.map((s) =>
          s.id === item.entity.stopId && s.status === 'PENDING'
            ? {
                ...s,
                status: body.outcome,
                recipientName: body.recipientName ?? null,
                failureReason: body.failureReason ?? null,
                notes: body.notes ?? null,
                completedAt: body.capturedAt ?? item.createdAt,
              }
            : s,
        ),
      };
    }
  }
  if (next !== run) {
    next = { ...next, completedStops: next.stops.filter((s) => s.status !== 'PENDING').length };
  }
  return { run: next, stops, runAction };
}
