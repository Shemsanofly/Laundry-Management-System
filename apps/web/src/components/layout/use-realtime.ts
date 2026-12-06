import { useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { io, type Socket } from 'socket.io-client';
import { toast } from 'sonner';
import { useAuth } from '@/features/auth/auth-context';
import { invalidateOperations } from '@/features/ops/queries';
import { invalidateProduction } from '@/features/production/queries';
import { getAccessToken, refreshSession } from '@/lib/api';
import type { NotificationDto } from '@/lib/types';

export type ConnectionState = 'connecting' | 'online' | 'offline';

/**
 * Real-time channel. The server places the socket in tenant/user rooms derived from the access
 * token, so the client cannot subscribe to anything it is not entitled to.
 */
export function useRealtime(): ConnectionState {
  const { status, session, reloadSession } = useAuth();
  const qc = useQueryClient();
  const [state, setState] = React.useState<ConnectionState>('connecting');
  const roleId = session?.user.role.id;
  const roleRef = React.useRef(roleId);
  roleRef.current = roleId;

  React.useEffect(() => {
    if (status !== 'authenticated') return;
    const socket: Socket = io({
      path: '/api/v1/realtime',
      auth: (cb) => cb({ token: getAccessToken() }),
      transports: ['websocket', 'polling'],
      reconnectionDelayMax: 15_000,
    });
    socket.on('connect', () => setState('online'));
    socket.on('disconnect', () => setState('offline'));
    socket.on('connect_error', (err) => {
      setState('offline');
      // Access token expired: refresh it, then let the client reconnect with the new one.
      if (err.message === 'UNAUTHENTICATED')
        void refreshSession().then((ok) => ok && socket.connect());
    });
    socket.on('notification:new', (n: NotificationDto) => {
      void qc.invalidateQueries({ queryKey: ['notifications'] });
      const show =
        n.severity === 'critical' || n.severity === 'warning' ? toast.warning : toast.info;
      show(n.title, { description: n.body ?? undefined });
    });
    socket.on('role:changed', (p: { roleId: string }) => {
      void qc.invalidateQueries({ queryKey: ['roles'] });
      if (p.roleId === roleRef.current) void reloadSession();
    });
    socket.on('session:changed', () => void reloadSession());
    // Another user moved an order or run: refresh the boards, lists, balances and dashboard.
    socket.on('order:changed', () => invalidateOperations(qc));
    socket.on('run:changed', () => invalidateOperations(qc));
    // A batch, machine or inspection changed: refresh the production board, stock and orders.
    socket.on('batch:changed', () => invalidateProduction(qc));
    socket.on('tenant:changed', () => {
      void qc.invalidateQueries({ queryKey: ['tenant'] });
      void reloadSession();
    });
    return () => {
      socket.disconnect();
    };
  }, [status, qc, reloadSession]);

  return state;
}
