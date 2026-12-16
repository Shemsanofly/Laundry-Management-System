import { useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { useNavigate } from 'react-router';
import { io, type Socket } from 'socket.io-client';
import { useAuth } from '@/features/auth/auth-context';
import { announceNotification } from '@/features/notifications/announce';
import { invalidateOperations } from '@/features/ops/queries';
import { invalidatePortal, invalidateServiceDesk } from '@/features/portal/queries';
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
  const navigate = useNavigate();
  const navigateRef = React.useRef(navigate);
  navigateRef.current = navigate;
  const settingsRef = React.useRef({
    timezone: session?.tenant.settings.timezone ?? 'Africa/Dar_es_Salaam',
    dateFormat: session?.tenant.settings.dateFormat ?? 'dd/MM/yyyy',
  });
  settingsRef.current = {
    timezone: session?.tenant.settings.timezone ?? 'Africa/Dar_es_Salaam',
    dateFormat: session?.tenant.settings.dateFormat ?? 'dd/MM/yyyy',
  };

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
      // A customer answered a quotation in the portal: refresh the quotation screens.
      if (n.type.startsWith('quotation.')) void qc.invalidateQueries({ queryKey: ['quotations'] });
      // A recurring schedule billed (or failed to): refresh its screens and the invoice lists.
      if (n.type.startsWith('recurring_invoice.')) {
        void qc.invalidateQueries({ queryKey: ['recurring-invoices'] });
        void qc.invalidateQueries({ queryKey: ['invoices'] });
      }
      announceNotification(n, (link) => void navigateRef.current(link), settingsRef.current);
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
    // Portal sockets only hear about their own organisation; staff hear about the service desk.
    socket.on('portal:changed', () => invalidatePortal(qc));
    socket.on('complaint:changed', () => invalidateServiceDesk(qc));
    socket.on('request:changed', () => invalidateServiceDesk(qc));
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
