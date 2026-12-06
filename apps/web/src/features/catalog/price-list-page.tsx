import {
  PRICING_UNITS,
  moneySchema,
  percentSchema,
  type LinenCategoryDto,
  type PriceListDetailDto,
  type PricingUnit,
  type ServiceDto,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftIcon,
  PencilIcon,
  RotateCcwIcon,
  SaveIcon,
  SearchXIcon,
  StarIcon,
  Trash2Icon,
} from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useBlocker, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { useConfirm } from '@/components/common/confirm-dialog';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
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
import { opsKeys, useLinenCategories, useServices } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { ApiError, api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { cn } from '@/lib/utils';
import { PriceListDialog } from './price-list-dialog';

interface Cell {
  unit: PricingUnit;
  unitPrice: string;
  expressSurchargePct: string;
}
type Matrix = Record<string, Cell>;
type CellErrors = Record<string, { unitPrice?: string; expressSurchargePct?: string }>;

const keyOf = (serviceId: string, categoryId: string) => `${serviceId}:${categoryId}`;

function toMatrix(list: PriceListDetailDto): Matrix {
  const m: Matrix = {};
  for (const i of list.items) {
    m[keyOf(i.serviceId, i.linenCategoryId)] = {
      unit: i.unit,
      unitPrice: i.unitPrice,
      expressSurchargePct: i.expressSurchargePct,
    };
  }
  return m;
}

/** Only priced cells are saved; a blank price means the pair is not offered on this list. */
function priced(m: Matrix) {
  return Object.entries(m)
    .filter(([, c]) => c.unitPrice.trim() !== '')
    .map(([k, c]) => {
      const [serviceId, linenCategoryId] = k.split(':') as [string, string];
      return {
        serviceId,
        linenCategoryId,
        unit: c.unit,
        unitPrice: c.unitPrice.trim(),
        expressSurchargePct: c.expressSurchargePct.trim() || '0',
      };
    })
    .sort((a, b) =>
      `${a.serviceId}${a.linenCategoryId}`.localeCompare(`${b.serviceId}${b.linenCategoryId}`),
    );
}

const same = (a: Matrix, b: Matrix) =>
  JSON.stringify(
    priced(a).map((i) => ({
      ...i,
      unitPrice: Number(i.unitPrice),
      expressSurchargePct: Number(i.expressSurchargePct),
    })),
  ) ===
  JSON.stringify(
    priced(b).map((i) => ({
      ...i,
      unitPrice: Number(i.unitPrice),
      expressSurchargePct: Number(i.expressSurchargePct),
    })),
  );

export function PriceListPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { can } = useAuth();
  const { confirm, dialog } = useConfirm();
  const editable = can('pricing.edit');
  const services = useServices(true);
  const categories = useLinenCategories(true);
  const list = useQuery({
    queryKey: opsKeys.priceList(id),
    queryFn: () => api<PriceListDetailDto>(`/price-lists/${id}`),
    retry: (count, err) => !(err instanceof ApiError && err.status === 404) && count < 2,
  });
  const [matrix, setMatrix] = React.useState<Matrix>({});
  const [errors, setErrors] = React.useState<CellErrors>({});
  const [editingList, setEditingList] = React.useState(false);

  const saved = React.useMemo(() => (list.data ? toMatrix(list.data) : {}), [list.data]);
  React.useEffect(() => {
    setMatrix(saved);
    setErrors({});
  }, [saved]);
  const dirty = editable && Boolean(list.data) && !same(matrix, saved);

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && currentLocation.pathname !== nextLocation.pathname,
  );
  React.useEffect(() => {
    if (blocker.state === 'blocked') {
      confirm({
        title: t('common.unsavedTitle'),
        description: t('common.unsavedDescription'),
        confirmLabel: t('common.discard'),
        destructive: true,
        onConfirm: () => blocker.proceed(),
        onCancel: () => blocker.reset(),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocker.state]);

  const save = useMutation({
    mutationFn: (items: ReturnType<typeof priced>) =>
      api<PriceListDetailDto>(`/price-lists/${id}/items`, { method: 'PUT', body: { items } }),
    onSuccess: (updated) => {
      qc.setQueryData(opsKeys.priceList(id), updated);
      void qc.invalidateQueries({ queryKey: opsKeys.priceLists });
      toast.success(t('catalog.prices.saved', { count: updated.items.length }));
    },
    onError: (err) => showApiError(err),
  });

  const submit = () => {
    const next: CellErrors = {};
    for (const [k, c] of Object.entries(matrix)) {
      if (c.unitPrice.trim() === '') continue;
      const price = moneySchema.safeParse(c.unitPrice);
      const pct = percentSchema.safeParse(c.expressSurchargePct.trim() || '0');
      if (!price.success || !pct.success) {
        next[k] = {
          unitPrice: price.success ? undefined : t('catalog.prices.invalidPrice'),
          expressSurchargePct: pct.success ? undefined : t('catalog.prices.invalidPercent'),
        };
      }
    }
    setErrors(next);
    if (Object.keys(next).length) {
      toast.error(t('catalog.prices.fixErrors'));
      return;
    }
    save.mutate(priced(matrix));
  };

  if (list.isPending || services.isPending || categories.isPending) {
    return (
      <div className="grid gap-4">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    );
  }
  if (list.isError) {
    if (list.error instanceof ApiError && list.error.status === 404) {
      return (
        <Card>
          <EmptyState
            icon={SearchXIcon}
            title={t('catalog.priceLists.notFound')}
            description={t('catalog.priceLists.notFoundDescription')}
            action={
              <Button asChild variant="outline" size="sm">
                <Link to="/catalog?tab=price-lists">
                  <ArrowLeftIcon /> {t('catalog.backToCatalog')}
                </Link>
              </Button>
            }
          />
        </Card>
      );
    }
    return (
      <ErrorState
        error={list.error}
        onRetry={() => void list.refetch()}
        className="bg-card rounded-xl border"
      />
    );
  }
  const p = list.data;
  const pricedKeys = new Set(Object.keys(saved));
  // Inactive services and categories stay visible only where this list still prices them.
  const shownServices = (services.data ?? []).filter(
    (s) => s.isActive || [...pricedKeys].some((k) => k.startsWith(`${s.id}:`)),
  );
  const shownCategories = (categories.data ?? []).filter(
    (c) => c.isActive || [...pricedKeys].some((k) => k.endsWith(`:${c.id}`)),
  );

  const update = (k: string, category: LinenCategoryDto, patch: Partial<Cell>) => {
    setMatrix((m) => ({
      ...m,
      [k]: {
        unit: m[k]?.unit ?? category.defaultUnit,
        unitPrice: m[k]?.unitPrice ?? '',
        expressSurchargePct: m[k]?.expressSurchargePct ?? '50',
        ...patch,
      },
    }));
    if (errors[k]) setErrors(({ [k]: _drop, ...rest }) => rest);
  };

  const remove = () =>
    confirm({
      title: t('catalog.priceLists.deleteTitle', { name: p.name }),
      description: t('catalog.priceLists.deleteDescription'),
      destructive: true,
      confirmLabel: t('common.delete'),
      onConfirm: async () => {
        try {
          await api(`/price-lists/${id}`, { method: 'DELETE' });
          void qc.invalidateQueries({ queryKey: opsKeys.priceLists });
          toast.success(t('catalog.deleted', { name: p.name }));
          void navigate('/catalog?tab=price-lists', { replace: true });
        } catch (err) {
          showApiError(err);
          throw err;
        }
      },
    });

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {p.name}
            {p.isDefault && (
              <Badge variant="default">
                <StarIcon className="size-3" /> {t('catalog.priceLists.default')}
              </Badge>
            )}
            {!p.isActive && <Badge variant="secondary">{t('catalog.inactive')}</Badge>}
          </span>
        }
        description={
          <span className="flex flex-wrap gap-x-4 gap-y-1">
            <span>{p.currency}</span>
            <span>
              {p.customer ? (
                can('customers.view') ? (
                  <Link className="text-primary hover:underline" to={`/customers/${p.customer.id}`}>
                    {p.customer.name}
                  </Link>
                ) : (
                  p.customer.name
                )
              ) : (
                t('catalog.priceLists.allCustomers')
              )}
            </span>
            {(p.validFrom || p.validTo) && (
              <span>
                {p.validFrom ? f.date(p.validFrom) : '…'} – {p.validTo ? f.date(p.validTo) : '…'}
              </span>
            )}
            <span>{t('catalog.priceLists.updated', { when: f.relative(p.updatedAt) })}</span>
          </span>
        }
        actions={
          <>
            <Button asChild variant="outline">
              <Link to="/catalog?tab=price-lists">
                <ArrowLeftIcon /> {t('catalog.backToCatalog')}
              </Link>
            </Button>
            {editable && (
              <Button variant="outline" onClick={() => setEditingList(true)}>
                <PencilIcon /> {t('catalog.priceLists.edit')}
              </Button>
            )}
            {can('pricing.delete') && (
              <Button variant="outline" className="text-destructive" onClick={remove}>
                <Trash2Icon /> {t('common.delete')}
              </Button>
            )}
          </>
        }
      />

      {p.notes && <p className="text-muted-foreground -mt-3 mb-5 text-sm">{p.notes}</p>}

      {shownServices.length === 0 || shownCategories.length === 0 ? (
        <Card>
          <EmptyState
            icon={SearchXIcon}
            title={t('catalog.prices.noCatalog')}
            description={t('catalog.prices.noCatalogDescription')}
            action={
              <Button asChild variant="outline" size="sm">
                <Link to="/catalog?tab=services">{t('catalog.tabs.services')}</Link>
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="grid gap-4 pb-20">
          <p className="text-muted-foreground text-sm">
            {editable ? t('catalog.prices.editHint') : t('catalog.prices.readOnlyHint')}
          </p>
          {shownServices.map((s) => (
            <ServicePrices
              key={s.id}
              service={s}
              categories={shownCategories}
              matrix={matrix}
              errors={errors}
              currency={p.currency}
              editable={editable}
              onChange={update}
            />
          ))}
        </div>
      )}

      {dirty && (
        <div
          role="region"
          aria-label={t('common.unsavedChanges')}
          className="bg-card fixed inset-x-4 bottom-4 z-30 mx-auto flex max-w-xl items-center justify-between gap-3 rounded-xl border px-4 py-3 shadow-lg"
        >
          <span className="text-sm font-medium">{t('common.unsavedChanges')}</span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setMatrix(saved);
                setErrors({});
              }}
            >
              <RotateCcwIcon /> {t('common.discard')}
            </Button>
            <Button size="sm" onClick={submit} loading={save.isPending}>
              <SaveIcon /> {t('catalog.prices.save')}
            </Button>
          </div>
        </div>
      )}

      {editable && (
        <PriceListDialog priceList={editingList ? p : null} onClose={() => setEditingList(false)} />
      )}
      {dialog}
    </>
  );
}

function ServicePrices({
  service,
  categories,
  matrix,
  errors,
  currency,
  editable,
  onChange,
}: {
  service: ServiceDto;
  categories: LinenCategoryDto[];
  matrix: Matrix;
  errors: CellErrors;
  currency: string;
  editable: boolean;
  onChange: (key: string, category: LinenCategoryDto, patch: Partial<Cell>) => void;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  const count = categories.filter(
    (c) => (matrix[keyOf(service.id, c.id)]?.unitPrice ?? '').trim() !== '',
  ).length;
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between gap-2 pb-3">
        <CardTitle className="flex items-center gap-2">
          {service.name}
          <span className="text-muted-foreground font-mono text-xs font-normal">
            {service.code}
          </span>
          {!service.isActive && <Badge variant="secondary">{t('catalog.inactive')}</Badge>}
        </CardTitle>
        <span className="text-muted-foreground text-xs">
          {t('catalog.prices.pricedCount', { count, total: categories.length })}
        </span>
      </CardHeader>
      <CardContent className="pt-0">
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow className="hover:bg-transparent">
                <TableHead className="min-w-40">{t('catalog.prices.category')}</TableHead>
                <TableHead className="w-36">{t('catalog.prices.unit')}</TableHead>
                <TableHead className="w-44">
                  {t('catalog.prices.unitPriceIn', { currency })}
                </TableHead>
                <TableHead className="w-32">{t('catalog.prices.express')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {categories.map((c) => {
                const k = keyOf(service.id, c.id);
                const cell = matrix[k];
                const err = errors[k];
                const label = `${service.name} – ${c.name}`;
                if (!editable) {
                  return (
                    <TableRow key={c.id}>
                      <TableCell className="font-medium">{c.name}</TableCell>
                      <TableCell className="text-muted-foreground">
                        {cell ? t(`pricingUnit.${cell.unit}`) : '—'}
                      </TableCell>
                      <TableCell className="tabular">
                        {cell ? f.money(cell.unitPrice, currency) : t('catalog.prices.notOffered')}
                      </TableCell>
                      <TableCell className="tabular">
                        {cell ? `+${cell.expressSurchargePct}%` : '—'}
                      </TableCell>
                    </TableRow>
                  );
                }
                const offered = (cell?.unitPrice ?? '').trim() !== '';
                return (
                  <TableRow key={c.id} className={cn(!offered && 'text-muted-foreground')}>
                    <TableCell className="font-medium">
                      {c.name}
                      {!c.isActive && (
                        <Badge variant="secondary" className="ml-2">
                          {t('catalog.inactive')}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      <Select
                        value={cell?.unit ?? c.defaultUnit}
                        onValueChange={(v) => onChange(k, c, { unit: v as PricingUnit })}
                      >
                        <SelectTrigger
                          className="h-8"
                          aria-label={t('catalog.prices.unitFor', { item: label })}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {PRICING_UNITS.map((u) => (
                            <SelectItem key={u} value={u}>
                              {t(`pricingUnit.${u}`)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell>
                      <Input
                        className="tabular h-8"
                        inputMode="decimal"
                        placeholder={t('catalog.prices.notOffered')}
                        value={cell?.unitPrice ?? ''}
                        aria-label={t('catalog.prices.priceFor', { item: label })}
                        aria-invalid={err?.unitPrice ? true : undefined}
                        title={err?.unitPrice}
                        onChange={(e) => onChange(k, c, { unitPrice: e.target.value })}
                      />
                      {err?.unitPrice && (
                        <p className="text-destructive mt-1 text-xs">{err.unitPrice}</p>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        <Input
                          className="tabular h-8"
                          inputMode="decimal"
                          value={cell?.expressSurchargePct ?? '50'}
                          disabled={!offered}
                          aria-label={t('catalog.prices.expressFor', { item: label })}
                          aria-invalid={err?.expressSurchargePct ? true : undefined}
                          onChange={(e) => onChange(k, c, { expressSurchargePct: e.target.value })}
                        />
                        <span aria-hidden>%</span>
                      </div>
                      {err?.expressSurchargePct && (
                        <p className="text-destructive mt-1 text-xs">{err.expressSurchargePct}</p>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}
