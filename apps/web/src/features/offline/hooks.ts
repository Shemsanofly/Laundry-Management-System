import * as React from 'react';
import { useAuth } from '@/features/auth/auth-context';
import { listOutbox, onOutboxChange } from './outbox';
import { syncEngine } from './sync';
import type { OutboxItem } from './types';

export function useOnline(): boolean {
  return React.useSyncExternalStore(
    (cb) => {
      window.addEventListener('online', cb);
      window.addEventListener('offline', cb);
      return () => {
        window.removeEventListener('online', cb);
        window.removeEventListener('offline', cb);
      };
    },
    () => navigator.onLine,
  );
}

export function useSyncState() {
  return React.useSyncExternalStore(
    (cb) => syncEngine.subscribe(cb),
    () => syncEngine.getState(),
  );
}

export interface OutboxView {
  loaded: boolean;
  /** The signed-in person's items, oldest first. */
  items: OutboxItem[];
  waiting: number;
  attention: number;
  /** Items saved on this device by other accounts (only counted, never shown). */
  otherAccounts: number;
}

const EMPTY: OutboxView = { loaded: false, items: [], waiting: 0, attention: 0, otherAccounts: 0 };

/** Live view of the outbox for the signed-in person. */
export function useOutbox(): OutboxView {
  const { session } = useAuth();
  const userId = session?.user.id;
  const tenantId = session?.tenant.id;
  const [all, setAll] = React.useState<OutboxItem[] | null>(null);

  React.useEffect(() => {
    let alive = true;
    const load = () =>
      void listOutbox()
        .then((items) => alive && setAll(items))
        .catch(() => alive && setAll([]));
    load();
    const off = onOutboxChange(load);
    return () => {
      alive = false;
      off();
    };
  }, []);

  return React.useMemo(() => {
    if (!all) return EMPTY;
    const items = all.filter((i) => i.userId === userId && i.tenantId === tenantId);
    return {
      loaded: true,
      items,
      waiting: items.filter((i) => i.status === 'pending' || i.status === 'syncing').length,
      attention: items.filter((i) => i.status === 'conflict' || i.status === 'failed').length,
      otherAccounts: all.length - items.length,
    };
  }, [all, userId, tenantId]);
}
