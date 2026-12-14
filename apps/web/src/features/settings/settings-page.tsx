import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { PageHeader } from '@/components/common/page-header';
import { ErrorState } from '@/components/common/states';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { adminKeys } from '@/features/admin-queries';
import { api } from '@/lib/api';
import type { TenantDto } from '@/lib/types';
import { BusinessSettingsForm } from './business-settings-form';
import { BillingPanel } from './billing-panel';
import { NotificationChannelsCard } from './plan-usage';
import { IntegrationsTab } from './integrations-tab';
import { MessagingSettings } from './messaging-settings';
import { WorkspaceProfileForm } from './workspace-profile-form';

const TABS = ['workspace', 'business', 'billing', 'messaging', 'integrations'] as const;
type Tab = (typeof TABS)[number];

export function SettingsPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  // `plan` was the old name of the billing tab; keep links to it working.
  const requested = params.get('tab') === 'plan' ? 'billing' : params.get('tab');
  const tab: Tab = TABS.includes(requested as Tab) ? (requested as Tab) : 'workspace';
  const tenant = useQuery({ queryKey: adminKeys.tenant, queryFn: () => api<TenantDto>('/tenant') });

  return (
    <>
      <PageHeader title={t('settings.title')} description={t('settings.description')} />
      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v }, { replace: true })}>
        <TabsList className="mb-5">
          {TABS.map((k) => (
            <TabsTrigger key={k} value={k}>
              {t(`settings.tabs.${k}`)}
            </TabsTrigger>
          ))}
        </TabsList>
        {tenant.isError ? (
          <ErrorState
            error={tenant.error}
            onRetry={() => void tenant.refetch()}
            className="bg-card rounded-xl border"
          />
        ) : tenant.isPending ? (
          <Skeleton className="h-96 w-full max-w-3xl rounded-xl" />
        ) : (
          <>
            <TabsContent value="workspace">
              <WorkspaceProfileForm tenant={tenant.data} />
            </TabsContent>
            <TabsContent value="business">
              <BusinessSettingsForm tenant={tenant.data} />
            </TabsContent>
            <TabsContent value="billing">
              <div className="grid gap-5">
                <BillingPanel />
                <NotificationChannelsCard />
              </div>
            </TabsContent>
            <TabsContent value="messaging">
              <MessagingSettings />
            </TabsContent>
            <TabsContent value="integrations">
              <IntegrationsTab />
            </TabsContent>
          </>
        )}
      </Tabs>
    </>
  );
}
