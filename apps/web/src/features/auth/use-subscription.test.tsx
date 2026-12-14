import type { AuthTokenResponse, MeResponse, SessionTenant } from '@linenflow/shared';
import { act, renderHook, waitFor } from '@testing-library/react';
import type * as React from 'react';
import { api, setSession } from '@/lib/api';
import { AuthProvider } from './auth-context';
import { useFeature, useSubscriptionAccess } from './use-subscription';

const FEATURES = {
  customerPortal: true,
  advancedReports: false,
  smsMessages: false,
  whatsappMessages: false,
  mobileMoneyPayments: false,
};

function me(
  subscription: SessionTenant['subscription'],
  opts: { permissions?: string[]; audience?: 'STAFF' | 'CUSTOMER' } = {},
): MeResponse {
  return {
    user: {
      id: 'u1',
      name: 'Owner',
      email: 'owner@example.test',
      phone: null,
      locale: 'en',
      avatarUrl: null,
      twoFactorEnabled: false,
      role: { id: 'r1', key: 'owner', name: 'Owner', audience: opts.audience ?? 'STAFF' },
      permissions: (opts.permissions ?? ['settings.view']) as MeResponse['user']['permissions'],
      branchIds: [],
      allBranches: true,
    },
    tenant: {
      id: 't1',
      slug: 'acme',
      name: 'Acme Laundry',
      status: 'ACTIVE',
      logoUrl: null,
      brandColor: null,
      settings: {
        defaultCurrency: 'TZS',
        timezone: 'Africa/Dar_es_Salaam',
        locale: 'en',
        dateFormat: 'dd/MM/yyyy',
      },
      subscription,
      features: FEATURES,
    },
  };
}

const token = (session: MeResponse): AuthTokenResponse => ({
  ...session,
  accessToken: 'test-token',
  accessTokenExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
});

const active: SessionTenant['subscription'] = {
  planCode: 'starter',
  planName: 'Starter',
  status: 'ACTIVE',
  trialEndsAt: null,
  currentPeriodEnd: new Date(Date.now() + 20 * 86_400_000).toISOString(),
  access: 'active',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <AuthProvider>{children}</AuthProvider>
);

function useBoth() {
  return {
    access: useSubscriptionAccess(),
    portal: useFeature('customerPortal'),
    costing: useFeature('advancedReports'),
  };
}

describe('useSubscriptionAccess and useFeature', () => {
  afterEach(() => {
    act(() => setSession(null));
    vi.unstubAllGlobals();
  });

  it('reflect the signed-in workspace', async () => {
    const { result } = renderHook(useBoth, { wrapper });
    expect(result.current.access).toMatchObject({ access: null, readOnly: false, banner: null });
    act(() => setSession(token(me(active))));
    await waitFor(() => expect(result.current.access.access).toBe('active'));
    expect(result.current.access).toMatchObject({ readOnly: false, canViewBilling: true });
    expect(result.current.portal).toBe(true);
    expect(result.current.costing).toBe(false);
  });

  it('only offers Billing to staff with settings.view', async () => {
    const { result } = renderHook(useBoth, { wrapper });
    act(() => setSession(token(me(active, { permissions: ['orders.view'] }))));
    await waitFor(() => expect(result.current.access.access).toBe('active'));
    expect(result.current.access.canViewBilling).toBe(false);
  });

  it('reloads the session when the API reports the subscription has lapsed', async () => {
    const lapsed = me({ ...active!, status: 'PAST_DUE', access: 'inactive' });
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/auth/me')) return json(200, lapsed);
      return json(402, {
        error: { code: 'SUBSCRIPTION_INACTIVE', message: 'Your subscription is not active' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(useBoth, { wrapper });
    act(() => setSession(token(me(active))));
    await waitFor(() => expect(result.current.access.access).toBe('active'));

    await expect(api('/customers', { method: 'POST', body: {} })).rejects.toMatchObject({
      status: 402,
      code: 'SUBSCRIPTION_INACTIVE',
    });
    await waitFor(() => expect(result.current.access.readOnly).toBe(true));
    expect(result.current.access.banner).toMatchObject({ kind: 'inactive', tone: 'destructive' });
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/api/v1/auth/me'))).toBe(true);
  });
});
