import type { PriceListDto } from '@linenflow/shared';
import { PlusIcon, StarIcon, TagsIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/features/auth/auth-context';
import { usePriceLists } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { LinenCategoriesTab, ServicesTab } from './catalog-items-tab';
import { PriceListDialog } from './price-list-dialog';

const TABS = ['price-lists', 'services', 'categories'] as const;
type Tab = (typeof TABS)[number];
const TAB_LABELS: Record<Tab, string> = {
  'price-lists': 'catalog.tabs.priceLists',
  services: 'catalog.tabs.services',
  categories: 'catalog.tabs.categories',
};

export function CatalogPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.includes(params.get('tab') as Tab)
    ? (params.get('tab') as Tab)
    : 'price-lists';
  return (
    <>
      <PageHeader title={t('catalog.title')} description={t('catalog.description')} />
      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v }, { replace: true })}>
        <TabsList className="mb-5">
          {TABS.map((k) => (
            <TabsTrigger key={k} value={k}>
              {t(TAB_LABELS[k])}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="price-lists">
          <PriceListsTab />
        </TabsContent>
        <TabsContent value="services">
          <ServicesTab />
        </TabsContent>
        <TabsContent value="categories">
          <LinenCategoriesTab />
        </TabsContent>
      </Tabs>
    </>
  );
}

function PriceListsTab() {
  const { t } = useTranslation();
  const f = useFormatters();
  const navigate = useNavigate();
  const { can } = useAuth();
  const lists = usePriceLists();
  const [creating, setCreating] = React.useState<PriceListDto | 'new' | null>(null);
  const open = (p: PriceListDto) => void navigate(`/catalog/price-lists/${p.id}`);

  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-muted-foreground text-sm">{t('catalog.priceLists.description')}</p>
        {can('pricing.create') && (
          <Button size="sm" onClick={() => setCreating('new')}>
            <PlusIcon /> {t('catalog.priceLists.add')}
          </Button>
        )}
      </div>
      {lists.isPending ? (
        <Skeleton className="h-48 rounded-xl" />
      ) : lists.isError ? (
        <ErrorState
          error={lists.error}
          onRetry={() => void lists.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : lists.data.length === 0 ? (
        <Card>
          <EmptyState
            icon={TagsIcon}
            title={t('catalog.priceLists.empty')}
            description={t('catalog.priceLists.emptyDescription')}
          />
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('catalog.priceLists.fields.name')}</TableHead>
                <TableHead>{t('catalog.priceLists.fields.currency')}</TableHead>
                <TableHead>{t('catalog.priceLists.fields.customer')}</TableHead>
                <TableHead className="hidden md:table-cell">
                  {t('catalog.priceLists.fields.validity')}
                </TableHead>
                <TableHead className="text-right">{t('catalog.priceLists.fields.items')}</TableHead>
                <TableHead>{t('catalog.fields.status')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lists.data.map((p) => (
                <TableRow
                  key={p.id}
                  tabIndex={0}
                  className="focus-visible:bg-muted cursor-pointer focus-visible:outline-none"
                  onClick={() => open(p)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      open(p);
                    }
                  }}
                >
                  <TableCell className="font-medium">
                    <span className="inline-flex items-center gap-2">
                      {p.name}
                      {p.isDefault && (
                        <Badge variant="default">
                          <StarIcon className="size-3" /> {t('catalog.priceLists.default')}
                        </Badge>
                      )}
                    </span>
                  </TableCell>
                  <TableCell>{p.currency}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {p.customer?.name ?? t('catalog.priceLists.allCustomers')}
                  </TableCell>
                  <TableCell className="text-muted-foreground hidden md:table-cell">
                    {p.validFrom || p.validTo
                      ? `${p.validFrom ? f.date(p.validFrom) : '…'} – ${p.validTo ? f.date(p.validTo) : '…'}`
                      : t('catalog.priceLists.always')}
                  </TableCell>
                  <TableCell className="tabular text-right">{f.number(p.itemCount)}</TableCell>
                  <TableCell>
                    {p.isActive ? (
                      <Badge variant="success">{t('catalog.active')}</Badge>
                    ) : (
                      <Badge variant="secondary">{t('catalog.inactive')}</Badge>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
      {can('pricing.create') && (
        <PriceListDialog priceList={creating} onClose={() => setCreating(null)} />
      )}
    </>
  );
}
