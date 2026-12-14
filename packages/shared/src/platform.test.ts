import { describe, expect, it } from 'vitest';
import {
  featureSet,
  platformCan,
  PLATFORM_PERMISSIONS,
  PLATFORM_ROLE_PERMISSIONS,
  subscriptionAccess,
  SUBSCRIPTION_GRACE_DAYS,
} from './platform.js';

const now = new Date('2026-12-14T12:00:00Z');
const days = (n: number) => new Date(now.getTime() + n * 86_400_000);

describe('subscriptionAccess', () => {
  it('treats a running trial as a trial and an ended one as inactive', () => {
    expect(
      subscriptionAccess({ status: 'TRIALING', trialEndsAt: days(3), currentPeriodEnd: null }, now),
    ).toBe('trial');
    expect(
      subscriptionAccess(
        { status: 'TRIALING', trialEndsAt: days(-1), currentPeriodEnd: null },
        now,
      ),
    ).toBe('inactive');
  });

  it('gives paid workspaces a grace period after the period ends', () => {
    const sub = (status: string, end: Date | null) => ({
      status,
      trialEndsAt: null,
      currentPeriodEnd: end,
    });
    expect(subscriptionAccess(sub('ACTIVE', days(10)), now)).toBe('active');
    expect(subscriptionAccess(sub('PAST_DUE', days(10)), now)).toBe('grace');
    expect(subscriptionAccess(sub('ACTIVE', days(-1)), now)).toBe('grace');
    expect(subscriptionAccess(sub('PAST_DUE', days(-SUBSCRIPTION_GRACE_DAYS + 1)), now)).toBe(
      'grace',
    );
    expect(subscriptionAccess(sub('PAST_DUE', days(-SUBSCRIPTION_GRACE_DAYS - 1)), now)).toBe(
      'inactive',
    );
  });

  it('treats cancelled, expired and missing subscriptions as inactive', () => {
    expect(subscriptionAccess(null, now)).toBe('inactive');
    for (const status of ['CANCELLED', 'EXPIRED', 'UNKNOWN']) {
      expect(
        subscriptionAccess({ status, trialEndsAt: days(5), currentPeriodEnd: days(5) }, now),
      ).toBe('inactive');
    }
  });
});

describe('featureSet', () => {
  it('reads plan features, ignores unknown keys and applies overrides', () => {
    const set = featureSet({ customerPortal: true, api: true, advancedReports: 'yes' }, [
      { feature: 'smsMessages', enabled: true },
      { feature: 'customerPortal', enabled: false },
      { feature: 'notAFeature', enabled: true },
    ]);
    expect(set).toEqual({
      customerPortal: false,
      advancedReports: false,
      smsMessages: true,
      whatsappMessages: false,
      mobileMoneyPayments: false,
    });
    expect(featureSet(null).customerPortal).toBe(false);
  });
});

describe('platform roles', () => {
  it('gives every permission to super-admins only', () => {
    expect([...PLATFORM_ROLE_PERMISSIONS.SUPER_ADMIN].sort()).toEqual(
      [...PLATFORM_PERMISSIONS].sort(),
    );
    expect(platformCan('SUPPORT', 'operators.manage')).toBe(false);
    expect(platformCan('BILLING', 'subscriptions.manage')).toBe(true);
    expect(platformCan('SUPPORT', 'subscriptions.manage')).toBe(false);
    expect(platformCan('BILLING', 'flags.manage')).toBe(false);
  });
});
