import { AlertTriangleIcon, InfoIcon, LockIcon, XIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { BILLING_PATH, type SubscriptionBanner as Banner } from '@/features/auth/subscription';
import { useSubscriptionAccess } from '@/features/auth/use-subscription';
import { useFormatters } from '@/hooks/use-formatters';
import { cn } from '@/lib/utils';

const DISMISS_KEY = 'lf.banner.dismissed';

/** Only the trial reminder can be dismissed, for the rest of the browser session. */
function dismissId(banner: Banner): string | null {
  return banner.kind === 'trialEnding' ? `trial:${banner.endsAt}` : null;
}

const TONES = {
  info: {
    icon: InfoIcon,
    className: 'border-info/30 bg-info/10 text-foreground [&>svg]:text-info',
  },
  warning: {
    icon: AlertTriangleIcon,
    className: 'border-warning/50 bg-warning/15 text-foreground [&>svg]:text-[oklch(0.5_0.12_65)]',
  },
  destructive: {
    icon: LockIcon,
    className: 'border-destructive/30 bg-destructive/10 text-foreground [&>svg]:text-destructive',
  },
} as const;

/**
 * Subscription notice at the top of the back office: trial ending soon (info), payment overdue
 * (warning) and read-only (destructive). The customer portal has its own layout and never shows it.
 */
export function SubscriptionBanner() {
  const { t } = useTranslation();
  const f = useFormatters();
  const { banner, canViewBilling } = useSubscriptionAccess();
  const [dismissed, setDismissed] = React.useState(() => sessionStorage.getItem(DISMISS_KEY));
  if (!banner) return null;
  const id = dismissId(banner);
  if (id && dismissed === id) return null;

  const tone = TONES[banner.tone];
  const Icon = tone.icon;
  let message: string;
  switch (banner.kind) {
    case 'trialEnding':
      message = t('billing.banner.trialEnding', {
        count: banner.daysLeft,
        date: f.date(banner.endsAt),
      });
      break;
    case 'grace':
      message = banner.readOnlyOn
        ? t('billing.banner.grace', { date: f.date(banner.readOnlyOn) })
        : t('billing.banner.graceNoDate');
      break;
    case 'inactive':
      message = t('billing.banner.inactive');
      break;
  }

  return (
    <div
      role={banner.tone === 'info' ? 'status' : 'alert'}
      data-testid="subscription-banner"
      data-kind={banner.kind}
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2 text-sm sm:px-6 lg:px-8 [&>svg]:size-4 [&>svg]:shrink-0',
        tone.className,
      )}
    >
      <Icon aria-hidden />
      <p className="min-w-0 flex-1">{message}</p>
      {canViewBilling ? (
        <Button asChild size="sm" variant={banner.tone === 'info' ? 'outline' : 'default'}>
          <Link to={BILLING_PATH}>
            {banner.kind === 'trialEnding'
              ? t('billing.banner.viewPlans')
              : t('billing.openBilling')}
          </Link>
        </Button>
      ) : (
        <span className="text-muted-foreground text-xs">{t('billing.banner.askAdmin')}</span>
      )}
      {id && (
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          aria-label={t('billing.banner.dismiss')}
          onClick={() => {
            sessionStorage.setItem(DISMISS_KEY, id);
            setDismissed(id);
          }}
        >
          <XIcon />
        </Button>
      )}
    </div>
  );
}
