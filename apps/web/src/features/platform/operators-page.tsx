import { zodResolver } from '@hookform/resolvers/zod';
import {
  PLATFORM_ROLES,
  operatorCreateRequestSchema,
  type OperatorCreateRequest,
  type PlatformOperatorRow,
  type PlatformRole,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  KeyRoundIcon,
  LockOpenIcon,
  MoreHorizontalIcon,
  PlusIcon,
  ShieldOffIcon,
  UserCheckIcon,
  UserXIcon,
  WandSparklesIcon,
} from 'lucide-react';
import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { DataTable } from '@/components/common/data-table';
import { Field } from '@/components/common/form-field';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useFormatters } from '@/hooks/use-formatters';
import { platformApi } from '@/lib/platform-api';
import { generatePassword } from '@/lib/utils';
import { usePlatformAuth } from './platform-auth';
import { ReasonDialog, showPlatformError } from './platform-ui';

const KEY = ['platform', 'operators'] as const;

function CreateOperatorDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const form = useForm<OperatorCreateRequest>({
    resolver: zodResolver(operatorCreateRequestSchema),
    defaultValues: { name: '', email: '', role: 'SUPPORT', password: '', reason: '' },
  });
  const { errors } = form.formState;
  React.useEffect(() => {
    if (open) form.reset();
  }, [open, form]);
  const create = useMutation({
    mutationFn: (body: OperatorCreateRequest) =>
      platformApi<PlatformOperatorRow>('/operators', { method: 'POST', body }),
    onSuccess: (op) => {
      void qc.invalidateQueries({ queryKey: KEY });
      toast.success(t('platform.operators.created', { name: op.name }));
      onClose();
    },
    onError: (err) => showPlatformError(err, form),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !create.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('platform.operators.newTitle')}</DialogTitle>
          <DialogDescription>{t('platform.operators.newDescription')}</DialogDescription>
        </DialogHeader>
        <form
          id="platform-operator"
          noValidate
          className="grid gap-4"
          onSubmit={form.handleSubmit((v) => create.mutate(v))}
        >
          <Field
            label={t('platform.operators.name')}
            htmlFor="op-name"
            error={errors.name?.message}
            required
          >
            <Input maxLength={120} {...form.register('name')} />
          </Field>
          <Field
            label={t('platform.login.email')}
            htmlFor="op-email"
            error={errors.email?.message}
            required
          >
            <Input type="email" autoComplete="off" {...form.register('email')} />
          </Field>
          <Field label={t('platform.operators.role')} htmlFor="op-role" required>
            {(control) => (
              <Controller
                control={form.control}
                name="role"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger {...control}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PLATFORM_ROLES.map((r) => (
                        <SelectItem key={r} value={r}>
                          {t(`platform.roles.${r}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            )}
          </Field>
          <Field
            label={t('platform.operators.initialPassword')}
            htmlFor="op-password"
            error={errors.password?.message}
            hint={t('platform.operators.passwordHint')}
            required
          >
            {(control) => (
              <div className="flex gap-2">
                <Input
                  {...control}
                  type="text"
                  autoComplete="new-password"
                  className="font-mono"
                  {...form.register('password')}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={t('platform.operators.generate')}
                  onClick={() =>
                    form.setValue('password', generatePassword(16), { shouldValidate: true })
                  }
                >
                  <WandSparklesIcon />
                </Button>
              </div>
            )}
          </Field>
          <Field
            label={t('platform.reason.label')}
            htmlFor="op-reason"
            error={errors.reason?.message}
            hint={t('platform.reason.hint')}
            required
          >
            <Textarea rows={2} maxLength={255} {...form.register('reason')} />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={create.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="platform-operator" loading={create.isPending}>
            {t('platform.operators.create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type OperatorAction = 'disable' | 'enable' | 'reset-2fa' | 'unlock';
/** A change waiting for its reason: one of the actions, or a new role. */
type PendingChange =
  | { op: PlatformOperatorRow; action: OperatorAction }
  | { op: PlatformOperatorRow; action: 'role'; role: PlatformRole };

export function OperatorsPage() {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const { session } = usePlatformAuth();
  const [creating, setCreating] = React.useState(false);
  const [pending, setPending] = React.useState<PendingChange | null>(null);
  const query = useQuery({
    queryKey: KEY,
    queryFn: ({ signal }) => platformApi<{ data: PlatformOperatorRow[] }>('/operators', { signal }),
    select: (r) => r.data,
  });
  const act = useMutation({
    mutationFn: ({ change, reason }: { change: PendingChange; reason: string }) =>
      change.action === 'role'
        ? platformApi<PlatformOperatorRow>(`/operators/${change.op.id}/role`, {
            method: 'PATCH',
            body: { role: change.role, reason },
          })
        : platformApi<PlatformOperatorRow>(`/operators/${change.op.id}/${change.action}`, {
            method: 'POST',
            body: { reason },
          }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: KEY });
      toast.success(t('platform.operators.saved'));
    },
  });

  const columns = React.useMemo<ColumnDef<PlatformOperatorRow, unknown>[]>(() => {
    const ask = (op: PlatformOperatorRow, action: OperatorAction) => setPending({ op, action });
    return [
      {
        id: 'name',
        header: t('platform.operators.name'),
        cell: ({ row: { original: op } }) => (
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 truncate font-medium">
              {op.name}
              {op.id === session?.operator.id && (
                <Badge variant="outline">{t('platform.operators.you')}</Badge>
              )}
            </div>
            <div className="text-muted-foreground truncate text-xs">{op.email}</div>
          </div>
        ),
      },
      {
        id: 'role',
        header: t('platform.operators.role'),
        cell: ({ row: { original: op } }) =>
          op.id === session?.operator.id ? (
            t(`platform.roles.${op.role}`)
          ) : (
            <Select
              value={op.role}
              onValueChange={(role) =>
                setPending({ op, action: 'role', role: role as PlatformRole })
              }
            >
              <SelectTrigger className="h-8 w-40" aria-label={t('platform.operators.role')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PLATFORM_ROLES.map((r) => (
                  <SelectItem key={r} value={r}>
                    {t(`platform.roles.${r}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ),
      },
      {
        id: 'status',
        header: t('platform.operators.status'),
        cell: ({ row: { original: op } }) => (
          <span className="flex flex-wrap gap-1">
            <Badge variant={op.isActive ? 'success' : 'secondary'}>
              {op.isActive ? t('platform.operators.active') : t('platform.operators.disabled')}
            </Badge>
            <Badge variant={op.twoFactorEnabled ? 'info' : 'warning'}>
              {op.twoFactorEnabled
                ? t('platform.operators.twoFactorOn')
                : t('platform.operators.twoFactorPending')}
            </Badge>
            {op.locked && <Badge variant="destructive">{t('platform.operators.locked')}</Badge>}
          </span>
        ),
      },
      {
        id: 'lastLogin',
        header: t('platform.operators.lastLogin'),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs">
            {row.original.lastLoginAt ? f.relative(row.original.lastLoginAt) : t('platform.never')}
          </span>
        ),
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">{t('common.moreActions')}</span>,
        cell: ({ row: { original: op } }) =>
          op.id === session?.operator.id ? null : (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={t('common.moreActions')}>
                  <MoreHorizontalIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {op.locked && (
                  <DropdownMenuItem onSelect={() => ask(op, 'unlock')}>
                    <LockOpenIcon /> {t('platform.operators.actions.unlock.label')}
                  </DropdownMenuItem>
                )}
                {op.twoFactorEnabled && (
                  <DropdownMenuItem onSelect={() => ask(op, 'reset-2fa')}>
                    <ShieldOffIcon /> {t('platform.operators.actions.reset-2fa.label')}
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                {op.isActive ? (
                  <DropdownMenuItem variant="destructive" onSelect={() => ask(op, 'disable')}>
                    <UserXIcon /> {t('platform.operators.actions.disable.label')}
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem onSelect={() => ask(op, 'enable')}>
                    <UserCheckIcon /> {t('platform.operators.actions.enable.label')}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          ),
      },
    ];
  }, [t, f, session]);

  return (
    <>
      <PageHeader
        title={t('platform.operators.title')}
        description={t('platform.operators.description')}
        actions={
          <Button onClick={() => setCreating(true)}>
            <PlusIcon /> {t('platform.operators.new')}
          </Button>
        }
      />
      {query.isError ? (
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          className="bg-card rounded-xl border"
        />
      ) : (
        <DataTable
          columns={columns}
          data={query.data}
          getRowId={(r) => r.id}
          loading={query.isFetching}
          empty={<EmptyState icon={KeyRoundIcon} title={t('platform.operators.empty')} />}
        />
      )}
      <p className="text-muted-foreground mt-3 text-xs">{t('platform.operators.cliNote')}</p>
      <CreateOperatorDialog open={creating} onClose={() => setCreating(false)} />
      <ReasonDialog
        open={Boolean(pending)}
        onClose={() => setPending(null)}
        title={
          !pending
            ? ''
            : pending.action === 'role'
              ? t('platform.operators.roleTitle', { name: pending.op.name })
              : t(`platform.operators.actions.${pending.action}.title`, { name: pending.op.name })
        }
        description={
          !pending
            ? undefined
            : pending.action === 'role'
              ? t('platform.operators.roleDescription', {
                  role: t(`platform.roles.${pending.role}`),
                })
              : t(`platform.operators.actions.${pending.action}.description`)
        }
        confirmLabel={
          !pending
            ? ''
            : pending.action === 'role'
              ? t('platform.operators.changeRole')
              : t(`platform.operators.actions.${pending.action}.label`)
        }
        destructive={pending?.action === 'disable' || pending?.action === 'reset-2fa'}
        onSubmit={async (reason) => {
          if (pending) await act.mutateAsync({ change: pending, reason });
        }}
      />
    </>
  );
}
