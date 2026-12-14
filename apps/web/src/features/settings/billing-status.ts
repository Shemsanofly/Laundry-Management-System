import type { BillingOverviewDto } from '@linenflow/shared';
import { inactiveReason } from '@/features/auth/subscription';

/**
 * The plain-language sentence that explains a workspace's subscription access on the Billing page:
 * a translation key under `billing.access` and the dates it mentions (ISO strings, formatted by the
 * caller in the workspace's time zone).
 */
export interface AccessExplanation {
  key: string;
  dates: Record<string, string>;
}

export function accessExplanation(b: BillingOverviewDto): AccessExplanation {
  const sub = b.subscription;
  switch (b.access) {
    case 'trial':
      return sub?.trialEndsAt
        ? { key: 'billing.access.trial', dates: { date: sub.trialEndsAt } }
        : { key: 'billing.access.trialNoEnd', dates: {} };
    case 'active':
      return sub?.currentPeriodEnd
        ? { key: 'billing.access.active', dates: { date: sub.currentPeriodEnd } }
        : { key: 'billing.access.activeNoEnd', dates: {} };
    case 'grace':
      return sub?.graceEndsAt
        ? { key: 'billing.access.grace', dates: { date: sub.graceEndsAt } }
        : { key: 'billing.access.graceNoDate', dates: {} };
    case 'inactive': {
      const { reason, since } = inactiveReason(
        sub && {
          planCode: sub.planCode,
          planName: sub.planName,
          status: sub.status,
          trialEndsAt: sub.trialEndsAt,
          currentPeriodEnd: sub.currentPeriodEnd,
          access: b.access,
        },
      );
      if ((reason === 'trialEnded' || reason === 'graceEnded') && !since)
        return { key: 'billing.access.inactive.noDate', dates: {} };
      return {
        key: `billing.access.inactive.${reason}`,
        dates: since ? { date: since } : {},
      };
    }
  }
}
