import type { TenantFeature } from '@linenflow/shared';
import { SparklesIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { BILLING_PATH } from '@/features/auth/subscription';
import { useSubscriptionAccess } from '@/features/auth/use-subscription';
import { cn } from '@/lib/utils';

/**
 * Shown in place of a screen or section whose plan feature the workspace does not have (the API
 * answers 402 FEATURE_NOT_IN_PLAN there anyway). Links to Billing for people who may open it.
 */
export function FeatureLocked({
  feature,
  className,
}: {
  feature: TenantFeature;
  className?: string;
}) {
  const { t } = useTranslation();
  const { canViewBilling } = useSubscriptionAccess();
  const name = t(`billing.features.${feature}.name`);
  return (
    <div
      data-testid="feature-locked"
      className={cn(
        'bg-card flex flex-col items-center justify-center rounded-xl border px-6 py-12 text-center',
        className,
      )}
    >
      <div className="bg-primary/10 text-primary mb-3 flex size-11 items-center justify-center rounded-full">
        <SparklesIcon className="size-5" />
      </div>
      <p className="text-sm font-medium">{t('billing.locked.title', { feature: name })}</p>
      <p className="text-muted-foreground mt-1 max-w-md text-sm">
        {t(`billing.features.${feature}.description`)}
      </p>
      <p className="text-muted-foreground mt-2 max-w-md text-sm">
        {canViewBilling ? t('billing.locked.upgrade') : t('billing.locked.askAdmin')}
      </p>
      {canViewBilling && (
        <Button asChild variant="outline" size="sm" className="mt-4">
          <Link to={BILLING_PATH}>{t('billing.locked.comparePlans')}</Link>
        </Button>
      )}
    </div>
  );
}
