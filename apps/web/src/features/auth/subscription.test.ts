import type { SessionTenant } from '@linenflow/shared';
import { accessExplanation } from '@/features/settings/billing-status';
import { setLanguage } from '@/i18n';
import { localizeApiError } from '@/lib/messages';
import { hasFeature, isBillingErrorCode, subscriptionBanner } from './subscription';

const DAY = 86_400_000;
const NOW = new Date('2026-06-15T09:00:00Z');
const at = (days: number) => new Date(NOW.getTime() + days * DAY).toISOString();

type Sub = NonNullable<SessionTenant['subscription']>;
const sub = (over: Partial<Sub>): Sub => ({
  planCode: 'starter',
  planName: 'Starter',
  status: 'ACTIVE',
  trialEndsAt: null,
  currentPeriodEnd: null,
  access: 'active',
  ...over,
});

describe('subscriptionBanner', () => {
  it('reminds about a trial ending within 7 days', () => {
    const banner = subscriptionBanner(
      sub({ status: 'TRIALING', access: 'trial', trialEndsAt: at(3) }),
      NOW,
    );
    expect(banner).toEqual({ kind: 'trialEnding', tone: 'info', endsAt: at(3), daysLeft: 3 });
  });

  it('rounds the days left up and says nothing about trials further out', () => {
    expect(
      subscriptionBanner(sub({ status: 'TRIALING', access: 'trial', trialEndsAt: at(0.2) }), NOW),
    ).toMatchObject({ kind: 'trialEnding', daysLeft: 1 });
    expect(
      subscriptionBanner(sub({ status: 'TRIALING', access: 'trial', trialEndsAt: at(7) }), NOW),
    ).toMatchObject({ daysLeft: 7 });
    expect(
      subscriptionBanner(sub({ status: 'TRIALING', access: 'trial', trialEndsAt: at(7.5) }), NOW),
    ).toBeNull();
    expect(
      subscriptionBanner(sub({ status: 'TRIALING', access: 'trial', trialEndsAt: null }), NOW),
    ).toBeNull();
  });

  it('shows nothing for an active subscription', () => {
    expect(subscriptionBanner(sub({ currentPeriodEnd: at(2) }), NOW)).toBeNull();
  });

  it('warns during the grace period with the date the workspace becomes read-only', () => {
    const banner = subscriptionBanner(
      sub({ status: 'PAST_DUE', access: 'grace', currentPeriodEnd: at(-3) }),
      NOW,
    );
    expect(banner).toEqual({ kind: 'grace', tone: 'warning', readOnlyOn: at(4) });
    expect(
      subscriptionBanner(sub({ status: 'PAST_DUE', access: 'grace', currentPeriodEnd: null }), NOW),
    ).toEqual({ kind: 'grace', tone: 'warning', readOnlyOn: null });
  });

  it('says why an inactive workspace is read-only', () => {
    expect(
      subscriptionBanner(sub({ status: 'TRIALING', access: 'inactive', trialEndsAt: at(-2) }), NOW),
    ).toEqual({ kind: 'inactive', tone: 'destructive', reason: 'trialEnded', since: at(-2) });
    expect(
      subscriptionBanner(
        sub({ status: 'PAST_DUE', access: 'inactive', currentPeriodEnd: at(-10) }),
        NOW,
      ),
    ).toEqual({ kind: 'inactive', tone: 'destructive', reason: 'graceEnded', since: at(-3) });
    expect(subscriptionBanner(sub({ status: 'CANCELLED', access: 'inactive' }), NOW)).toMatchObject(
      { reason: 'cancelled', since: null },
    );
    expect(subscriptionBanner(sub({ status: 'EXPIRED', access: 'inactive' }), NOW)).toMatchObject({
      reason: 'expired',
    });
    // No subscription at all is read-only too.
    expect(subscriptionBanner(null, NOW)).toEqual({
      kind: 'inactive',
      tone: 'destructive',
      reason: 'none',
      since: null,
    });
  });

  it('follows the access the API reported rather than the client clock', () => {
    // The trial end date has passed on this clock, but the API still says trial: no read-only.
    expect(
      subscriptionBanner(sub({ status: 'TRIALING', access: 'trial', trialEndsAt: at(-1) }), NOW),
    ).toBeNull();
  });
});

describe('helpers', () => {
  it('reads features defensively', () => {
    const features = {
      customerPortal: true,
      advancedReports: false,
      smsMessages: false,
      whatsappMessages: false,
      mobileMoneyPayments: false,
    };
    expect(hasFeature(features, 'customerPortal')).toBe(true);
    expect(hasFeature(features, 'advancedReports')).toBe(false);
    expect(hasFeature(undefined, 'customerPortal')).toBe(false);
  });

  it('recognises plan and subscription errors', () => {
    expect(isBillingErrorCode('SUBSCRIPTION_INACTIVE')).toBe(true);
    expect(isBillingErrorCode('FEATURE_NOT_IN_PLAN')).toBe(true);
    expect(isBillingErrorCode('PLAN_LIMIT_REACHED')).toBe(true);
    expect(isBillingErrorCode('FORBIDDEN')).toBe(false);
  });
});

describe('accessExplanation (Billing page)', () => {
  const base = {
    limits: { maxUsers: 3, maxBranches: 1 },
    usage: { users: 1, branches: 1 },
    features: {
      customerPortal: true,
      advancedReports: false,
      smsMessages: false,
      whatsappMessages: false,
      mobileMoneyPayments: false,
    },
    payments: [],
    plans: [],
  };
  const subscription = {
    status: 'ACTIVE' as const,
    planCode: 'starter',
    planName: 'Starter',
    monthlyPrice: '49',
    currency: 'USD',
    trialEndsAt: null,
    currentPeriodStart: null,
    currentPeriodEnd: null,
    graceEndsAt: null,
    cancelledAt: null,
  };

  it('explains each access level', () => {
    expect(
      accessExplanation({
        ...base,
        access: 'trial',
        subscription: { ...subscription, status: 'TRIALING', trialEndsAt: at(5) },
      }),
    ).toEqual({ key: 'billing.access.trial', dates: { date: at(5) } });
    expect(
      accessExplanation({
        ...base,
        access: 'active',
        subscription: { ...subscription, currentPeriodEnd: at(20), graceEndsAt: at(27) },
      }),
    ).toEqual({ key: 'billing.access.active', dates: { date: at(20) } });
    expect(
      accessExplanation({
        ...base,
        access: 'grace',
        subscription: {
          ...subscription,
          status: 'PAST_DUE',
          currentPeriodEnd: at(-2),
          graceEndsAt: at(5),
        },
      }),
    ).toEqual({ key: 'billing.access.grace', dates: { date: at(5) } });
    expect(
      accessExplanation({
        ...base,
        access: 'inactive',
        subscription: { ...subscription, status: 'TRIALING', trialEndsAt: at(-4) },
      }),
    ).toEqual({ key: 'billing.access.inactive.trialEnded', dates: { date: at(-4) } });
    expect(
      accessExplanation({
        ...base,
        access: 'inactive',
        subscription: { ...subscription, status: 'PAST_DUE', currentPeriodEnd: at(-9) },
      }),
    ).toEqual({ key: 'billing.access.inactive.graceEnded', dates: { date: at(-2) } });
    expect(accessExplanation({ ...base, access: 'inactive', subscription: null })).toEqual({
      key: 'billing.access.inactive.none',
      dates: {},
    });
    expect(
      accessExplanation({
        ...base,
        access: 'inactive',
        subscription: { ...subscription, status: 'TRIALING', trialEndsAt: null },
      }),
    ).toEqual({ key: 'billing.access.inactive.noDate', dates: {} });
  });
});

describe('plan and subscription error messages', () => {
  afterEach(async () => {
    await setLanguage('en');
  });

  it('are friendly and translated', async () => {
    await setLanguage('sw');
    expect(localizeApiError('SUBSCRIPTION_INACTIVE', 'Your subscription is not active')).toMatch(
      /la kusoma tu/,
    );
    expect(localizeApiError('FEATURE_NOT_IN_PLAN', 'Your plan does not include')).toMatch(
      /Mpango wako haujumuishi/,
    );
    expect(
      localizeApiError(
        'PLAN_LIMIT_REACHED',
        'Your Starter plan allows up to 3 users. Upgrade your plan to add more.',
      ),
    ).toBe(
      'Mpango wako wa Starter unaruhusu hadi watumiaji 3. Pandisha mpango wako ili kuongeza zaidi.',
    );
    await setLanguage('en');
    expect(localizeApiError('PORTAL_NOT_AVAILABLE', 'x')).toMatch(
      /customer portal isn.t available/,
    );
  });
});
