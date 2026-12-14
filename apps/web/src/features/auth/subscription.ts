import {
  graceEndsAt,
  type FeatureSet,
  type SessionTenant,
  type SubscriptionAccess,
} from '@linenflow/shared';

/** Where people with `settings.view` read about and arrange their subscription. */
export const BILLING_PATH = '/settings?tab=billing';
/** Support request about billing (the Support area opens a new billing request from this). */
export const BILLING_SUPPORT_PATH = '/support?new=billing';

/** A trial ending within this many days shows a reminder banner. */
export const TRIAL_REMINDER_DAYS = 7;

/** API error codes caused by the plan or the subscription, not by the request itself. */
export const BILLING_ERROR_CODES = [
  'FEATURE_NOT_IN_PLAN',
  'SUBSCRIPTION_INACTIVE',
  'PLAN_LIMIT_REACHED',
] as const;

export function isBillingErrorCode(code: string): boolean {
  return (BILLING_ERROR_CODES as readonly string[]).includes(code);
}

type SessionSubscription = SessionTenant['subscription'];

/** Why a workspace is read-only, for the plain-language explanation. */
export type InactiveReason = 'none' | 'trialEnded' | 'graceEnded' | 'cancelled' | 'expired';

export type SubscriptionBanner =
  | { kind: 'trialEnding'; tone: 'info'; endsAt: string; daysLeft: number }
  | { kind: 'grace'; tone: 'warning'; readOnlyOn: string | null }
  | { kind: 'inactive'; tone: 'destructive'; reason: InactiveReason; since: string | null };

const DAY = 86_400_000;

export function inactiveReason(sub: SessionSubscription): {
  reason: InactiveReason;
  since: string | null;
} {
  if (!sub) return { reason: 'none', since: null };
  switch (sub.status) {
    case 'TRIALING':
      return { reason: 'trialEnded', since: sub.trialEndsAt };
    case 'ACTIVE':
    case 'PAST_DUE':
      return {
        reason: 'graceEnded',
        since: graceEndsAt(sub.currentPeriodEnd)?.toISOString() ?? null,
      };
    case 'CANCELLED':
      return { reason: 'cancelled', since: null };
    default:
      return { reason: 'expired', since: null };
  }
}

/**
 * The banner the app shell shows for a subscription, or null. `access` comes from the API (the
 * real control); dates only decide whether a trial is close enough to its end to remind people.
 */
export function subscriptionBanner(
  sub: SessionSubscription,
  now: Date = new Date(),
): SubscriptionBanner | null {
  const access: SubscriptionAccess = sub?.access ?? 'inactive';
  switch (access) {
    case 'trial': {
      if (!sub?.trialEndsAt) return null;
      const left = new Date(sub.trialEndsAt).getTime() - now.getTime();
      if (left <= 0 || left > TRIAL_REMINDER_DAYS * DAY) return null;
      return {
        kind: 'trialEnding',
        tone: 'info',
        endsAt: sub.trialEndsAt,
        daysLeft: Math.max(1, Math.ceil(left / DAY)),
      };
    }
    case 'grace':
      return {
        kind: 'grace',
        tone: 'warning',
        readOnlyOn: graceEndsAt(sub?.currentPeriodEnd ?? null)?.toISOString() ?? null,
      };
    case 'inactive':
      return { kind: 'inactive', tone: 'destructive', ...inactiveReason(sub) };
    default:
      return null;
  }
}

/** A feature of the workspace's plan; false while the session is unknown. */
export function hasFeature(
  features: FeatureSet | undefined | null,
  feature: keyof FeatureSet,
): boolean {
  return features?.[feature] === true;
}
