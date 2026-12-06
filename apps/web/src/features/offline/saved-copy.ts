import * as React from 'react';
import { ApiError, onSessionChange } from '@/lib/api';
import { offlineDb } from './db';

/**
 * Last copy of the screens a driver needs on the road (their runs and each run's stops), kept on
 * the device per person. A read that cannot reach the server falls back to it; the copy is
 * deleted when the person signs out.
 */

const savedAt = new Map<string, number>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

function cacheKey(userId: string, key: readonly unknown[]) {
  return `${userId}:${JSON.stringify(key)}`;
}

export async function withSavedCopy<T>(
  userId: string,
  key: readonly unknown[],
  fetcher: () => Promise<T>,
): Promise<T> {
  const id = cacheKey(userId, key);
  try {
    const data = await fetcher();
    void offlineDb()
      .then((db) => db.put('cache', { key: id, userId, data, savedAt: Date.now() }))
      .catch(() => undefined);
    if (savedAt.delete(id)) notify();
    return data;
  } catch (err) {
    if (err instanceof ApiError && err.status === 0) {
      const copy = await offlineDb()
        .then((db) => db.get('cache', id))
        .catch(() => undefined);
      if (copy) {
        savedAt.set(id, copy.savedAt);
        notify();
        return copy.data as T;
      }
    }
    throw err;
  }
}

/** When the screen shows the saved copy instead of fresh data: the time it was saved. */
export function useSavedCopyTime(userId: string, key: readonly unknown[]): number | null {
  const id = cacheKey(userId, key);
  return React.useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => savedAt.get(id) ?? null,
  );
}

export async function clearSavedCopies() {
  savedAt.clear();
  notify();
  try {
    await (await offlineDb()).clear('cache');
  } catch {
    /* storage unavailable: nothing was saved */
  }
}

// Signing out removes the saved screens (the outbox stays: it holds work not yet sent).
onSessionChange((me) => {
  if (!me) void clearSavedCopies();
});
