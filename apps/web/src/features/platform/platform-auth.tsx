import type {
  PlatformLoginResponse,
  PlatformPermission,
  PlatformSessionResponse,
} from '@linenflow/shared';
import { QueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { ApiError } from '@/lib/api';
import {
  onPlatformSessionChange,
  platformAuthPost,
  refreshPlatformSession,
  setPlatformSession,
  type PlatformSignOutReason,
} from '@/lib/platform-api';

/**
 * Query cache of the console, separate from the workspace app's: no key, entry or session state
 * is shared. Cleared when the operator signs out. Reads of a workspace are audited server-side,
 * so the console refetches deliberately rather than on every window focus.
 */
export const platformQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: false,
      retry: (count, error) => {
        if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
        return count < 2;
      },
    },
    mutations: { retry: false },
  },
});

type Status = 'loading' | 'authenticated' | 'anonymous';

interface PlatformAuthValue {
  status: Status;
  session: Omit<PlatformSessionResponse, 'accessToken' | 'accessTokenExpiresAt'> | null;
  /** Why the operator was signed out (idle timeout, revoked session …), until the next sign-in. */
  signOutReason: PlatformSignOutReason | null;
  login: (email: string, password: string) => Promise<PlatformLoginResponse>;
  verify: (challengeToken: string, code: string) => Promise<void>;
  logout: () => Promise<void>;
  can: (permission: PlatformPermission) => boolean;
  canAny: (permissions: PlatformPermission[]) => boolean;
}

const PlatformAuthContext = React.createContext<PlatformAuthValue | null>(null);

export function PlatformAuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = React.useState<{
    status: Status;
    session: PlatformAuthValue['session'];
    reason: PlatformSignOutReason | null;
  }>({ status: 'loading', session: null, reason: null });

  React.useEffect(() => {
    const off = onPlatformSessionChange((s, reason) => {
      if (s) {
        setState({
          status: 'authenticated',
          session: { operator: s.operator, permissions: s.permissions },
          reason: null,
        });
      } else {
        platformQueryClient.clear();
        setState((prev) => ({ status: 'anonymous', session: null, reason: reason ?? prev.reason }));
      }
    });
    void refreshPlatformSession().then((res) => {
      if (!res) setState((s) => (s.status === 'loading' ? { ...s, status: 'anonymous' } : s));
    });
    return () => {
      off();
    };
  }, []);

  const value = React.useMemo<PlatformAuthValue>(() => {
    const permissions = new Set(state.session?.permissions ?? []);
    return {
      status: state.status,
      session: state.session,
      signOutReason: state.reason,
      login: (email, password) =>
        platformAuthPost<PlatformLoginResponse>('/auth/login', { email, password }),
      async verify(challengeToken, code) {
        setPlatformSession(
          await platformAuthPost<PlatformSessionResponse>('/auth/login/verify', {
            challengeToken,
            code,
          }),
        );
      },
      async logout() {
        try {
          await platformAuthPost('/auth/logout', undefined, true);
        } finally {
          setState((s) => ({ ...s, reason: null }));
          setPlatformSession(null);
        }
      },
      can: (p) => permissions.has(p),
      canAny: (ps) => ps.some((p) => permissions.has(p)),
    };
  }, [state]);

  return <PlatformAuthContext.Provider value={value}>{children}</PlatformAuthContext.Provider>;
}

export function usePlatformAuth() {
  const ctx = React.useContext(PlatformAuthContext);
  if (!ctx) throw new Error('usePlatformAuth must be used inside PlatformAuthProvider');
  return ctx;
}
