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
  onApiError,
  onSessionChange,
  refreshSession,
  setSession,
  updateSessionProfile,
} from '@/lib/api';
import { queryClient } from '@/lib/query-client';
import i18n, { setLanguage } from '@/i18n';
import { isBillingErrorCode } from './subscription';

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
/** Why the app signed someone out, shown once on the sign-in page (e.g. PORTAL_NOT_AVAILABLE). */
export const SIGN_OUT_REASON_KEY = 'lf.signOutReason';

/** Plan, features and subscription status are re-read at most this often on window focus. */
const SESSION_FOCUS_REFRESH_MS = 60_000;
/** …and at most this often after the API reports a plan or subscription problem. */
const SESSION_ERROR_REFRESH_MS = 5_000;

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
    const offPortal = onApiError((error) => {
      if (error.code !== 'PORTAL_NOT_AVAILABLE') return;
      // The laundry's plan no longer includes the portal: end this portal session and say why
      // on the sign-in page.
      sessionStorage.setItem(SIGN_OUT_REASON_KEY, error.code);
      setSession(null);
    });
    // Silent sign-in from the HttpOnly refresh cookie.
    void refreshSession().then((res) => {
      if (!res)
        setState((s) => (s.status === 'loading' ? { status: 'anonymous', session: null } : s));
    });
    return () => {
      off();
      offPortal();
    };
  }, []);

  // Keep plan, features and subscription status current without signing out: re-read the
  // session when the window regains focus, and when the API answers with a plan or subscription
  // error (an operator may have changed the plan, or the subscription may have lapsed).
  const authenticated = state.status === 'authenticated';
  React.useEffect(() => {
    if (!authenticated) return;
    // The session was just loaded: skip focus reloads for a while, but let an error reload now.
    let lastLoad = Date.now() - SESSION_ERROR_REFRESH_MS;
    let inFlight = false;
    const reload = (minGap: number) => {
      if (inFlight || Date.now() - lastLoad < minGap) return;
      inFlight = true;
      lastLoad = Date.now();
      api<MeResponse>('/auth/me')
        .then(updateSessionProfile)
        .catch(() => undefined)
        .finally(() => {
          inFlight = false;
        });
    };
    const onFocus = () => {
      if (document.visibilityState === 'visible') reload(SESSION_FOCUS_REFRESH_MS);
    };
    const offError = onApiError((error) => {
      if (isBillingErrorCode(error.code)) reload(SESSION_ERROR_REFRESH_MS);
    });
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      offError();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [authenticated]);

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
