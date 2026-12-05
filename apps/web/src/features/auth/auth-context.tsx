import type {
  AuthTokenResponse,
  LoginInput,
  LoginResponse,
  MeResponse,
  PermissionKey,
} from '@linenflow/shared';
import * as React from 'react';
import {
  api,
  authPost,
  onSessionChange,
  refreshSession,
  setSession,
  updateSessionProfile,
} from '@/lib/api';
import { queryClient } from '@/lib/query-client';
import i18n, { setLanguage } from '@/i18n';

type Status = 'loading' | 'authenticated' | 'anonymous';

interface AuthContextValue {
  status: Status;
  session: MeResponse | null;
  login: (input: LoginInput) => Promise<LoginResponse>;
  completeTwoFactor: (challengeToken: string, code: string) => Promise<void>;
  acceptSession: (res: AuthTokenResponse) => void;
  logout: () => Promise<void>;
  reloadSession: () => Promise<void>;
  can: (permission: PermissionKey) => boolean;
  canAny: (permissions: PermissionKey[]) => boolean;
}

const AuthContext = React.createContext<AuthContextValue | null>(null);

export const LAST_WORKSPACE_KEY = 'lf.workspace';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = React.useState<{ status: Status; session: MeResponse | null }>({
    status: 'loading',
    session: null,
  });

  React.useEffect(() => {
    const off = onSessionChange((me) => {
      setState({ status: me ? 'authenticated' : 'anonymous', session: me });
      if (me) {
        localStorage.setItem(LAST_WORKSPACE_KEY, me.tenant.slug);
        if (i18n.language !== me.user.locale) void setLanguage(me.user.locale);
      } else {
        queryClient.clear();
      }
    });
    // Silent sign-in from the HttpOnly refresh cookie.
    void refreshSession().then((res) => {
      if (!res)
        setState((s) => (s.status === 'loading' ? { status: 'anonymous', session: null } : s));
    });
    return () => {
      off();
    };
  }, []);

  const value = React.useMemo<AuthContextValue>(() => {
    const permissions = new Set(state.session?.user.permissions ?? []);
    return {
      ...state,
      async login(input) {
        const res = await authPost<LoginResponse>('/auth/login', input);
        if (!('twoFactorRequired' in res)) setSession(res);
        return res;
      },
      async completeTwoFactor(challengeToken, code) {
        setSession(await authPost<AuthTokenResponse>('/auth/login/2fa', { challengeToken, code }));
      },
      acceptSession: (res) => setSession(res),
      async logout() {
        try {
          await authPost('/auth/logout', undefined, true);
        } finally {
          setSession(null);
        }
      },
      async reloadSession() {
        updateSessionProfile(await api<MeResponse>('/auth/me'));
      },
      can: (p) => permissions.has(p),
      canAny: (ps) => ps.some((p) => permissions.has(p)),
    };
  }, [state]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = React.useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

/** Session for pages rendered inside the authenticated shell. */
export function useSession(): MeResponse {
  const { session } = useAuth();
  if (!session) throw new Error('useSession requires an authenticated session');
  return session;
}
