import { useMutation, useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { DownloadIcon, ScrollTextIcon, SearchIcon, XIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { DataTable } from '@/components/common/data-table';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { useAuth } from '@/features/auth/auth-context';
import { useFormatters } from '@/hooks/use-formatters';
import { api, download } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import type { AuditLogDto, Paginated } from '@/lib/types';
import { AUDIT_ACTION_FILTERS, auditActionLabel } from './audit-labels';

const ALL = '__all';

/** `yyyy-mm-dd` from a date input → ISO instant at the start / end of that local day. */
function dayBound(value: string, end: boolean): string | undefined {
  if (!value) return undefined;
  const d = new Date(`${value}T${end ? '23:59:59.999' : '00:00:00'}`);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

export function AuditLogPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const { can } = useAuth();
  const [action, setAction] = React.useState(ALL);
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [selected, setSelected] = React.useState<AuditLogDto | null>(null);
  React.useEffect(() => setPage(1), [action, from, to]);

  const filters = {
    action: action === ALL ? undefined : action,
    from: dayBound(from, false),
    to: dayBound(to, true),
  };
  const query = useQuery({
    queryKey: ['audit-logs', filters, page],
    queryFn: ({ signal }) =>
      api<Paginated<AuditLogDto>>('/audit-logs', {
        signal,
        query: { ...filters, page, pageSize: 25 },
      }),
    placeholderData: (prev) => prev,
  });
  const exportCsv = useMutation({
    mutationFn: () => download('/audit-logs/export', filters, 'audit-log.csv'),
    onError: (err) => showApiError(err),
  });

  const columns = React.useMemo<ColumnDef<AuditLogDto, unknown>[]>(
    () => [
      {
        id: 'createdAt',
        header: t('audit.fields.when'),
        cell: ({ row }) => (
          <span className="tabular text-muted-foreground whitespace-nowrap">
            {f.dateTime(row.original.createdAt)}
          </span>
        ),
      },
      {
        id: 'actor',
        header: t('audit.fields.actor'),
        cell: ({ row: { original: a } }) =>
          a.actor ? (
            <div className="min-w-0">
              <div className="truncate font-medium">{a.actor.name}</div>
              <div className="text-muted-foreground truncate text-xs">{a.actor.email}</div>
            </div>
          ) : (
            <span className="text-muted-foreground">
              {t(`audit.actor.${a.actorType}`, { defaultValue: a.actorType })}
            </span>
          ),
      },
      {
        id: 'action',
        header: t('audit.fields.action'),
        cell: ({ row }) => (
          <span className="font-medium">{auditActionLabel(t, row.original.action)}</span>
        ),
      },
      {
        id: 'entity',
        header: t('audit.fields.entity'),
        cell: ({ row: { original: a } }) =>
          a.entityType ? (
            <Badge variant="outline">
              {t(`audit.entities.${a.entityType}`, { defaultValue: a.entityType })}
            </Badge>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: 'ip',
        header: t('audit.fields.ip'),
        cell: ({ row }) => (
          <span className="text-muted-foreground font-mono text-xs">{row.original.ip ?? '—'}</span>
        ),
      },
    ],
    [t, f],
  );

  const filtersActive = action !== ALL || Boolean(from) || Boolean(to);
  const clear = () => {
    setAction(ALL);
    setFrom('');
    setTo('');
  };

  return (
    <>
      <PageHeader
        title={t('audit.title')}
        description={t('audit.description')}
        actions={
          can('audit_logs.export') && (
            <Button
              variant="outline"
              loading={exportCsv.isPending}
              onClick={() => exportCsv.mutate()}
            >
              <DownloadIcon /> {t('audit.export')}
            </Button>
          )
        }
      />
      <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="grid gap-1.5">
          <Label htmlFor="audit-action" className="text-muted-foreground text-xs">
            {t('audit.fields.action')}
          </Label>
          <Select value={action} onValueChange={setAction}>
            <SelectTrigger id="audit-action" className="sm:w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('audit.anyAction')}</SelectItem>
              {AUDIT_ACTION_FILTERS.map((a) => (
                <SelectItem key={a} value={a}>
                  {t(`audit.groups.${a.replace('.', '')}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="audit-from" className="text-muted-foreground text-xs">
            {t('audit.from')}
          </Label>
          <Input
            id="audit-from"
            type="date"
            className="sm:w-40"
            value={from}
            max={to || undefined}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="audit-to" className="text-muted-foreground text-xs">
            {t('audit.to')}
          </Label>
          <Input
            id="audit-to"
            type="date"
            className="sm:w-40"
            value={to}
            min={from || undefined}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
        {filtersActive && (
          <Button variant="ghost" size="sm" onClick={clear}>
            <XIcon /> {t('common.clearFilters')}
          </Button>
        )}
      </div>
      {query.isError ? (
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : (
        <DataTable
          columns={columns}
          data={query.data?.data}
          loading={query.isFetching}
          getRowId={(a) => a.id}
          meta={query.data?.meta}
          onPageChange={setPage}
          onRowClick={setSelected}
          empty={
            filtersActive ? (
              <EmptyState
                icon={SearchIcon}
                title={t('audit.noMatches')}
                description={t('common.tryDifferentFilters')}
              />
            ) : (
              <EmptyState icon={ScrollTextIcon} title={t('audit.empty')} />
            )
          }
        />
      )}
      <Sheet open={Boolean(selected)} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent>
          {selected && (
            <>
              <SheetHeader>
                <SheetTitle>{auditActionLabel(t, selected.action)}</SheetTitle>
                <SheetDescription>{f.dateTime(selected.createdAt)}</SheetDescription>
              </SheetHeader>
              <SheetBody>
                <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2.5 text-sm">
                  <dt className="text-muted-foreground">{t('audit.fields.actor')}</dt>
                  <dd>
                    {selected.actor
                      ? `${selected.actor.name} (${selected.actor.email})`
                      : t(`audit.actor.${selected.actorType}`, {
                          defaultValue: selected.actorType,
                        })}
                  </dd>
                  <dt className="text-muted-foreground">{t('audit.fields.actionKey')}</dt>
                  <dd className="font-mono text-xs">{selected.action}</dd>
                  <dt className="text-muted-foreground">{t('audit.fields.entity')}</dt>
                  <dd className="break-all">
                    {selected.entityType
                      ? `${selected.entityType} · ${selected.entityId ?? ''}`
                      : '—'}
                  </dd>
                  <dt className="text-muted-foreground">{t('audit.fields.ip')}</dt>
                  <dd className="font-mono text-xs">{selected.ip ?? '—'}</dd>
                  <dt className="text-muted-foreground">{t('audit.fields.device')}</dt>
                  <dd className="break-words text-xs">{selected.userAgent ?? '—'}</dd>
                  <dt className="text-muted-foreground">{t('audit.fields.requestId')}</dt>
                  <dd className="break-all font-mono text-xs">{selected.requestId ?? '—'}</dd>
                </dl>
                <h3 className="mb-2 mt-6 text-sm font-medium">{t('audit.fields.changes')}</h3>
                {selected.changes ? (
                  <pre className="bg-muted max-h-96 overflow-auto rounded-md p-3 font-mono text-xs leading-relaxed">
                    {JSON.stringify(selected.changes, null, 2)}
                  </pre>
                ) : (
                  <p className="text-muted-foreground text-sm">{t('audit.noChanges')}</p>
                )}
              </SheetBody>
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
