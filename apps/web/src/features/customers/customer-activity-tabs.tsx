/** Read-only tabs of the customer page: applicable prices, orders and invoices. */
import type {
  CustomerDto,
  InvoiceSummaryDto,
  OrderSummaryDto,
  PriceQuoteDto,
} from '@linenflow/shared';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  ClipboardListIcon,
  ExternalLinkIcon,
  FileTextIcon,
  PlusIcon,
  TagsIcon,
} from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { DataTable } from '@/components/common/data-table';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAuth } from '@/features/auth/auth-context';
import { InvoiceStatusBadge, OrderStatusBadge } from '@/features/ops/badges';
import { opsKeys, useLinenCategories, useServices } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import type { Paginated } from '@/lib/types';

export function CustomerPricingTab({ customer }: { customer: CustomerDto }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const { can } = useAuth();
  const services = useServices(true);
  const categories = useLinenCategories(true);
  const quote = useQuery({
    queryKey: [...opsKeys.priceLists, 'quote', customer.id],
    queryFn: () => api<PriceQuoteDto>('/price-lists/quote', { query: { customerId: customer.id } }),
  });

  const serviceName = (id: string) => services.data?.find((s) => s.id === id)?.name ?? '—';
  const category = (id: string) => categories.data?.find((c) => c.id === id);

  if (quote.isPending) return <Skeleton className="h-48 rounded-xl" />;
  if (quote.isError)
    return (
      <ErrorState
        error={quote.error}
        onRetry={() => void quote.refetch()}
        className="bg-card rounded-xl border"
      />
    );
  const q = quote.data;
  if (!q.priceList)
    return (
      <Card>
        <EmptyState
          icon={TagsIcon}
          title={t('customers.pricing.noList')}
          description={t('customers.pricing.noListDescription', { currency: customer.currency })}
          action={
            can('pricing.view') ? (
              <Button asChild variant="outline" size="sm">
                <Link to="/catalog?tab=price-lists">{t('customers.pricing.manage')}</Link>
              </Button>
            ) : undefined
          }
        />
      </Card>
    );

  const rows = [...q.items].sort((a, b) =>
    `${serviceName(a.serviceId)} ${category(a.linenCategoryId)?.name ?? ''}`.localeCompare(
      `${serviceName(b.serviceId)} ${category(b.linenCategoryId)?.name ?? ''}`,
    ),
  );

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-2">
        <div>
          <CardTitle>{t('customers.pricing.title', { name: q.priceList.name })}</CardTitle>
          <CardDescription>{t('customers.pricing.description')}</CardDescription>
        </div>
        {can('pricing.view') && (
          <Button asChild variant="outline" size="sm">
            <Link to={`/catalog/price-lists/${q.priceList.id}`}>
              <ExternalLinkIcon /> {t('customers.pricing.open')}
            </Link>
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t('customers.pricing.noItems')}</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader className="bg-muted/40">
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t('catalog.prices.service')}</TableHead>
                  <TableHead>{t('catalog.prices.category')}</TableHead>
                  <TableHead>{t('catalog.prices.unit')}</TableHead>
                  <TableHead className="text-right">{t('catalog.prices.unitPrice')}</TableHead>
                  <TableHead className="text-right">{t('catalog.prices.express')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell>{serviceName(i.serviceId)}</TableCell>
                    <TableCell>{category(i.linenCategoryId)?.name ?? '—'}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {t(`pricingUnit.${i.unit}`)}
                    </TableCell>
                    <TableCell className="tabular text-right">
                      {f.money(i.unitPrice, q.priceList!.currency)}
                    </TableCell>
                    <TableCell className="tabular text-right">+{i.expressSurchargePct}%</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function CustomerOrdersTab({ customer }: { customer: CustomerDto }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const navigate = useNavigate();
  const { can } = useAuth();
  const [page, setPage] = React.useState(1);
  const orders = useQuery({
    queryKey: [...opsKeys.orders, 'list', { customerId: customer.id, page }],
    queryFn: ({ signal }) =>
      api<Paginated<OrderSummaryDto>>('/orders', {
        signal,
        query: { customerId: customer.id, page, pageSize: 10, sort: 'createdAt', order: 'desc' },
      }),
    placeholderData: (prev) => prev,
  });

  const columns = React.useMemo<ColumnDef<OrderSummaryDto, unknown>[]>(
    () => [
      {
        id: 'orderNumber',
        header: t('customers.orders.number'),
        cell: ({ row }) => (
          <span className="font-mono text-xs font-medium">{row.original.orderNumber}</span>
        ),
      },
      {
        id: 'status',
        header: t('customers.orders.status'),
        cell: ({ row }) => <OrderStatusBadge status={row.original.status} />,
      },
      {
        id: 'location',
        header: t('customers.orders.location'),
        cell: ({ row }) => (
          <span className="text-muted-foreground">{row.original.location?.name ?? '—'}</span>
        ),
      },
      {
        id: 'pieces',
        header: t('customers.orders.pieces'),
        cell: ({ row }) => <span className="tabular">{f.number(row.original.pieces)}</span>,
      },
      {
        id: 'subtotal',
        header: t('customers.orders.value'),
        cell: ({ row }) => (
          <span className="tabular">{f.money(row.original.subtotal, row.original.currency)}</span>
        ),
      },
      {
        id: 'createdAt',
        header: t('customers.orders.created'),
        cell: ({ row }) => (
          <span className="text-muted-foreground">{f.date(row.original.createdAt)}</span>
        ),
      },
    ],
    [t, f],
  );

  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-muted-foreground text-sm">{t('customers.orders.description')}</p>
        {can('orders.create') && customer.isActive && (
          <Button asChild size="sm">
            <Link to={`/orders/new?customerId=${customer.id}`}>
              <PlusIcon /> {t('customers.orders.new')}
            </Link>
          </Button>
        )}
      </div>
      {orders.isError ? (
        <ErrorState
          error={orders.error}
          onRetry={() => void orders.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : (
        <DataTable
          columns={columns}
          data={orders.data?.data}
          getRowId={(o) => o.id}
          loading={orders.isFetching}
          meta={orders.data?.meta}
          onPageChange={setPage}
          onRowClick={(o) => void navigate(`/orders/${o.id}`)}
          empty={
            <EmptyState
              icon={ClipboardListIcon}
              title={t('customers.orders.empty')}
              description={t('customers.orders.emptyDescription')}
            />
          }
        />
      )}
    </>
  );
}

export function CustomerInvoicesTab({ customer }: { customer: CustomerDto }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const navigate = useNavigate();
  const [page, setPage] = React.useState(1);
  const invoices = useQuery({
    queryKey: [...opsKeys.invoices, 'list', { customerId: customer.id, page }],
    queryFn: ({ signal }) =>
      api<Paginated<InvoiceSummaryDto>>('/invoices', {
        signal,
        query: { customerId: customer.id, page, pageSize: 10 },
      }),
    placeholderData: (prev) => prev,
  });

  const columns = React.useMemo<ColumnDef<InvoiceSummaryDto, unknown>[]>(
    () => [
      {
        id: 'number',
        header: t('customers.invoices.number'),
        cell: ({ row }) => (
          <span className="font-mono text-xs font-medium">
            {row.original.invoiceNumber ?? t('customers.invoices.draft')}
          </span>
        ),
      },
      {
        id: 'status',
        header: t('customers.invoices.status'),
        cell: ({ row }) => (
          <InvoiceStatusBadge status={row.original.status} overdue={row.original.isOverdue} />
        ),
      },
      {
        id: 'issueDate',
        header: t('customers.invoices.issued'),
        cell: ({ row }) => (
          <span className="text-muted-foreground">
            {row.original.issueDate ? f.date(row.original.issueDate) : '—'}
          </span>
        ),
      },
      {
        id: 'dueDate',
        header: t('customers.invoices.due'),
        cell: ({ row }) => (
          <span className="text-muted-foreground">
            {row.original.dueDate ? f.date(row.original.dueDate) : '—'}
          </span>
        ),
      },
      {
        id: 'total',
        header: t('customers.invoices.total'),
        cell: ({ row }) => (
          <span className="tabular">{f.money(row.original.total, row.original.currency)}</span>
        ),
      },
      {
        id: 'balance',
        header: t('customers.invoices.balance'),
        cell: ({ row }) => (
          <span className="tabular">{f.money(row.original.balance, row.original.currency)}</span>
        ),
      },
    ],
    [t, f],
  );

  return invoices.isError ? (
    <ErrorState
      error={invoices.error}
      onRetry={() => void invoices.refetch()}
      className="bg-card rounded-xl border"
    />
  ) : (
    <DataTable
      columns={columns}
      data={invoices.data?.data}
      getRowId={(i) => i.id}
      loading={invoices.isFetching}
      meta={invoices.data?.meta}
      onPageChange={setPage}
      onRowClick={(i) => void navigate(`/invoices/${i.id}`)}
      empty={
        <EmptyState
          icon={FileTextIcon}
          title={t('customers.invoices.empty')}
          description={t('customers.invoices.emptyDescription')}
        />
      }
    />
  );
}
