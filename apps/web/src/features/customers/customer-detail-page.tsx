import type { CustomerDto } from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftIcon, MailIcon, MapPinIcon, PhoneIcon, SearchXIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useParams, useSearchParams } from 'react-router';
import { FeatureLocked } from '@/components/common/feature-locked';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/features/auth/auth-context';
import { useFeature } from '@/features/auth/use-subscription';
import { opsKeys } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { ApiError, api } from '@/lib/api';
import { cn } from '@/lib/utils';
import {
  CustomerInvoicesTab,
  CustomerOrdersTab,
  CustomerPricingTab,
} from './customer-activity-tabs';
import { CustomerContactsTab } from './customer-contacts-tab';
import { CustomerContractsTab } from './customer-contracts-tab';
import { CustomerDetailsTab } from './customer-details-tab';
import { CustomerLocationsTab } from './customer-locations-tab';
import { CustomerPortalTab } from './customer-portal-tab';
import { CustomerStatementTab } from './customer-statement-tab';

const TABS = [
  'details',
  'locations',
  'contacts',
  'contracts',
  'pricing',
  'orders',
  'invoices',
  'statement',
  'portal',
] as const;
type Tab = (typeof TABS)[number];

const TAB_LABELS: Record<Tab, string> = {
  details: 'customers.tabs.details',
  locations: 'customers.tabs.locations',
  contacts: 'customers.tabs.contacts',
  contracts: 'customers.tabs.contracts',
  pricing: 'customers.tabs.pricing',
  orders: 'customers.tabs.orders',
  invoices: 'customers.tabs.invoices',
  statement: 'customers.tabs.statement',
  portal: 'customers.tabs.portal',
};

export function CustomerDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const f = useFormatters();
  const { can, canAny } = useAuth();
  const portalInPlan = useFeature('customerPortal');
  const [params, setParams] = useSearchParams();
  const customer = useQuery({
    queryKey: opsKeys.customer(id),
    queryFn: () => api<CustomerDto>(`/customers/${id}`),
    retry: (count, err) => !(err instanceof ApiError && err.status === 404) && count < 2,
  });

  const visible: Record<Tab, boolean> = {
    details: true,
    locations: true,
    contacts: true,
    contracts: can('contracts.view'),
    pricing: canAny(['pricing.view', 'orders.create', 'orders.edit']),
    orders: can('orders.view'),
    invoices: can('invoices.view'),
    statement: can('invoices.view') && can('payments.view'),
    portal: can('users.view'),
  };
  const tabs = TABS.filter((k) => visible[k]);
  const requested = params.get('tab') as Tab | null;
  const tab: Tab = requested && tabs.includes(requested) ? requested : 'details';

  if (customer.isPending) {
    return (
      <div className="grid gap-4">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    );
  }
  if (customer.isError) {
    if (customer.error instanceof ApiError && customer.error.status === 404) {
      return (
        <Card>
          <EmptyState
            icon={SearchXIcon}
            title={t('customers.notFound')}
            description={t('customers.notFoundDescription')}
            action={
              <Button asChild variant="outline" size="sm">
                <Link to="/customers">
                  <ArrowLeftIcon /> {t('customers.backToList')}
                </Link>
              </Button>
            }
          />
        </Card>
      );
    }
    return (
      <ErrorState
        error={customer.error}
        onRetry={() => void customer.refetch()}
        className="bg-card rounded-xl border"
      />
    );
  }
  const c = customer.data;
  const balance = [
    { key: 'outstanding', label: t('customers.balance.outstanding'), value: c.balance.outstanding },
    {
      key: 'overdue',
      label: t('customers.balance.overdue'),
      value: c.balance.overdue,
      warn: Number(c.balance.overdue) > 0,
    },
    { key: 'unapplied', label: t('customers.balance.unapplied'), value: c.balance.unapplied },
    {
      key: 'credit',
      label: t('customers.balance.creditAvailable'),
      value: c.balance.creditAvailable,
      warn: c.balance.creditAvailable !== null && Number(c.balance.creditAvailable) <= 0,
    },
  ];

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {c.name}
            {c.isActive ? (
              <Badge variant="success">{t('customers.active')}</Badge>
            ) : (
              <Badge variant="secondary">{t('customers.inactive')}</Badge>
            )}
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="font-mono text-xs">{c.code}</span>
            <span>{t(`customerType.${c.type}`)}</span>
            {c.city && (
              <span className="inline-flex items-center gap-1">
                <MapPinIcon className="size-3.5" /> {c.city}
              </span>
            )}
            {c.phone && (
              <a
                href={`tel:${c.phone}`}
                className="hover:text-foreground inline-flex items-center gap-1"
              >
                <PhoneIcon className="size-3.5" /> {c.phone}
              </a>
            )}
            {c.email && (
              <a
                href={`mailto:${c.email}`}
                className="hover:text-foreground inline-flex items-center gap-1"
              >
                <MailIcon className="size-3.5" /> {c.email}
              </a>
            )}
          </span>
        }
        actions={
          <Button asChild variant="outline">
            <Link to="/customers">
              <ArrowLeftIcon /> {t('customers.backToList')}
            </Link>
          </Button>
        }
      />

      {can('invoices.view') && (
        <section
          aria-label={t('customers.balance.title')}
          className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4"
        >
          {balance.map((b) => (
            <Card key={b.key}>
              <CardContent className="px-4 py-3">
                <p className="text-muted-foreground text-xs">{b.label}</p>
                <p
                  className={cn(
                    'tabular mt-0.5 text-lg font-semibold',
                    b.warn && 'text-destructive',
                  )}
                >
                  {b.value === null ? t('customers.balance.noLimit') : f.money(b.value, c.currency)}
                </p>
              </CardContent>
            </Card>
          ))}
        </section>
      )}

      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v }, { replace: true })}>
        <div className="mb-5 overflow-x-auto">
          <TabsList>
            {tabs.map((k) => (
              <TabsTrigger key={k} value={k}>
                {t(TAB_LABELS[k])}
                {k === 'locations' && (
                  <span className="text-muted-foreground tabular text-xs">
                    {c.locations.length}
                  </span>
                )}
                {k === 'contacts' && (
                  <span className="text-muted-foreground tabular text-xs">{c.contacts.length}</span>
                )}
                {k === 'orders' && c.openOrders > 0 && (
                  <span className="text-muted-foreground tabular text-xs">{c.openOrders}</span>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <TabsContent value="details">
          <CustomerDetailsTab customer={c} />
        </TabsContent>
        <TabsContent value="locations">
          <CustomerLocationsTab customer={c} />
        </TabsContent>
        <TabsContent value="contacts">
          <CustomerContactsTab customer={c} />
        </TabsContent>
        {visible.contracts && (
          <TabsContent value="contracts">
            <CustomerContractsTab customer={c} />
          </TabsContent>
        )}
        {visible.pricing && (
          <TabsContent value="pricing">
            <CustomerPricingTab customer={c} />
          </TabsContent>
        )}
        {visible.orders && (
          <TabsContent value="orders">
            <CustomerOrdersTab customer={c} />
          </TabsContent>
        )}
        {visible.invoices && (
          <TabsContent value="invoices">
            <CustomerInvoicesTab customer={c} />
          </TabsContent>
        )}
        {visible.statement && (
          <TabsContent value="statement">
            <CustomerStatementTab customer={c} />
          </TabsContent>
        )}
        {visible.portal && (
          <TabsContent value="portal">
            {portalInPlan ? (
              <CustomerPortalTab customer={c} />
            ) : (
              <FeatureLocked feature="customerPortal" />
            )}
          </TabsContent>
        )}
      </Tabs>
    </>
  );
}
