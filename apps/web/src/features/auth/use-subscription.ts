import type { SessionTenant, SubscriptionAccess, TenantFeature } from '@linenflow/shared';
import { useTranslation } from 'react-i18next';
import { useAuth } from './auth-context';
import { hasFeature, subscriptionBanner, type SubscriptionBanner } from './subscription';

/**
 * Whether the workspace's plan includes a feature (after per-workspace overrides). The API is the
 * real control; use this only to avoid dead ends in the UI.
 */
export function useFeature(feature: TenantFeature): boolean {
  const { session } = useAuth();
  return hasFeature(session?.tenant.features, feature);
}

export interface SubscriptionAccessState {
  /** Null while nobody is signed in. */
  access: SubscriptionAccess | null;
  /** The workspace is read-only until the subscription is renewed. */
  readOnly: boolean;
  subscription: SessionTenant['subscription'];
  /** The banner the app shell shows, if any. */
  banner: SubscriptionBanner | null;
  /** The person may open the Billing page (staff with settings.view). */
  canViewBilling: boolean;
}

export function useSubscriptionAccess(now?: Date): SubscriptionAccessState {
  const { session, can } = useAuth();
  if (!session)
    return {
      access: null,
      readOnly: false,
      subscription: null,
      banner: null,
      canViewBilling: false,
    };
  const subscription = session.tenant.subscription;
  const access = subscription?.access ?? 'inactive';
  return {
    access,
    readOnly: access === 'inactive',
    subscription,
    banner: subscriptionBanner(subscription, now),
    canViewBilling: session.user.role.audience !== 'CUSTOMER' && can('settings.view'),
  };
}

/**
 * For create and edit buttons: disabled while the workspace is read-only, with the reason as a
 * tooltip. The API refuses the write anyway (402 SUBSCRIPTION_INACTIVE); this only saves a click.
 */
export function useWriteAccess(): { readOnly: boolean; reason: string | undefined } {
  const { t } = useTranslation();
  const { readOnly } = useSubscriptionAccess();
  return { readOnly, reason: readOnly ? t('billing.readOnly.actionDisabled') : undefined };
}
