import * as React from 'react';
import { useAuth } from '@/features/auth/auth-context';
import './saved-copy';
import { syncEngine } from './sync';

const INTERVAL_MS = 30_000;

/** Runs the outbox for the signed-in person: on start, when back online, and every 30 s. */
export function OfflineSync() {
  const { session } = useAuth();
  const userId = session?.user.id;
  const tenantId = session?.tenant.id;

  React.useEffect(() => {
    // A new session (signing in again after a 401) resumes a paused queue.
    syncEngine.setUser(userId && tenantId ? { id: userId, tenantId } : null);
    if (!userId) return;
    const drain = () => {
      if (navigator.onLine) void syncEngine.drain();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') drain();
    };
    drain();
    window.addEventListener('online', drain);
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(drain, INTERVAL_MS);
    return () => {
      window.removeEventListener('online', drain);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, [userId, tenantId, session]);

  return null;
}
