/** Small building blocks shared by the platform console pages. */
import type {
  SubscriptionAccess,
  SubscriptionStatus,
  SupportPriority,
  SupportTicketStatus,
  TenantStatus,
} from '@linenflow/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { operatorReasonSchema } from '@linenflow/shared';
import type { LucideIcon } from 'lucide-react';
import * as React from 'react';
import { useForm, type FieldValues, type Path, type UseFormReturn } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { z } from 'zod';
import { Field } from '@/components/common/form-field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import i18n from '@/i18n';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';

type Variant = React.ComponentProps<typeof Badge>['variant'];

const TENANT_VARIANT: Record<TenantStatus, Variant> = {
  TRIAL: 'info',
  ACTIVE: 'success',
  SUSPENDED: 'warning',
  CANCELLED: 'secondary',
};
export function TenantStatusBadge({ status }: { status: TenantStatus }) {
  const { t } = useTranslation();
  return <Badge variant={TENANT_VARIANT[status]}>{t(`platform.tenantStatus.${status}`)}</Badge>;
}

const SUB_VARIANT: Record<SubscriptionStatus, Variant> = {
  TRIALING: 'info',
  ACTIVE: 'success',
  PAST_DUE: 'warning',
  CANCELLED: 'secondary',
  EXPIRED: 'destructive',
};
export function SubscriptionStatusBadge({ status }: { status: SubscriptionStatus }) {
  const { t } = useTranslation();
  return <Badge variant={SUB_VARIANT[status]}>{t(`platform.subscriptionStatus.${status}`)}</Badge>;
}

const ACCESS_VARIANT: Record<SubscriptionAccess, Variant> = {
  trial: 'info',
  active: 'success',
  grace: 'warning',
  inactive: 'destructive',
};
export function AccessBadge({ access }: { access: SubscriptionAccess }) {
  const { t } = useTranslation();
  return (
    <Badge variant={ACCESS_VARIANT[access]} className="font-normal">
      {t(`platform.access.${access}`)}
    </Badge>
  );
}

const TICKET_VARIANT: Record<SupportTicketStatus, Variant> = {
  OPEN: 'info',
  IN_PROGRESS: 'default',
  WAITING_ON_CUSTOMER: 'warning',
  RESOLVED: 'success',
  CLOSED: 'secondary',
};
export function TicketStatusBadge({ status }: { status: SupportTicketStatus }) {
  const { t } = useTranslation();
  return <Badge variant={TICKET_VARIANT[status]}>{t(`support.status.${status}`)}</Badge>;
}

const PRIORITY_VARIANT: Record<SupportPriority, Variant> = {
  LOW: 'secondary',
  NORMAL: 'outline',
  HIGH: 'warning',
  URGENT: 'destructive',
};
export function TicketPriorityBadge({ priority }: { priority: SupportPriority }) {
  const { t } = useTranslation();
  return <Badge variant={PRIORITY_VARIANT[priority]}>{t(`support.priority.${priority}`)}</Badge>;
}

/** A headline figure. */
export function Stat({
  label,
  value,
  hint,
  icon: Icon,
  loading,
  className,
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  icon?: LucideIcon;
  loading?: boolean;
  className?: string;
}) {
  return (
    <Card className={cn('flex flex-col gap-1 p-4', className)}>
      <div className="text-muted-foreground flex items-center justify-between text-xs font-medium">
        <span>{label}</span>
        {Icon && <Icon className="size-4" aria-hidden />}
      </div>
      {loading ? (
        <Skeleton className="mt-1 h-7 w-20" />
      ) : (
        <div className="tabular text-2xl font-semibold tracking-tight">{value}</div>
      )}
      {hint && <div className="text-muted-foreground text-xs">{hint}</div>}
    </Card>
  );
}

/** A label and its value in a detail list. */
export function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-3 py-1.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** Bytes as KB / MB / GB (binary units). */
export function formatBytes(bytes: number, locale: string): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  const n = new Intl.NumberFormat(locale === 'sw' ? 'sw-TZ' : 'en-US', {
    maximumFractionDigits: i === 0 ? 0 : 1,
  }).format(v);
  return `${n} ${units[i]}`;
}

/** Local date-time input value (YYYY-MM-DDTHH:mm) ⇄ ISO string. */
export function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function localInputToIso(v: string): string {
  return new Date(v).toISOString();
}

/** Plain date input value (YYYY-MM-DD, local) → ISO of local midnight. */
export function dateInputToIso(v: string): string {
  const [y, m, d] = v.split('-').map(Number);
  return new Date(y!, m! - 1, d!).toISOString();
}
export function toDateInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Shows a console API error: validation details on the form's fields, anything else as a toast.
 * (The workspace helper in form-errors.ts links to the workspace Billing page, which is wrong here.)
 */
export function showPlatformError<T extends FieldValues>(error: unknown, form?: UseFormReturn<T>) {
  if (error instanceof ApiError) {
    let mapped = false;
    if (form) {
      const fields = Object.keys(form.getValues());
      for (const d of error.details) {
        const key = d.path.split('.')[0] as Path<T>;
        if (key && fields.includes(key)) {
          form.setError(key, { type: 'server', message: d.message });
          mapped = true;
        }
      }
    }
    if (!mapped)
      toast.error(error.message, {
        description: error.requestId
          ? i18n.t('errors.reference', { id: error.requestId.slice(0, 8) })
          : undefined,
      });
    return;
  }
  toast.error(i18n.t('errors.generic'));
}

const reasonFormSchema = z.object({ reason: operatorReasonSchema });

/**
 * A confirmation that asks for the reason of a privileged change; the reason is stored in the
 * audit log. The dialog stays open until `onSubmit` settles, so a failure stays visible.
 */
export function ReasonDialog({
  open,
  onClose,
  title,
  description,
  confirmLabel,
  destructive,
  onSubmit,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: React.ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  onSubmit: (reason: string) => Promise<unknown>;
  children?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const id = React.useId();
  const form = useForm<z.infer<typeof reasonFormSchema>>({
    resolver: zodResolver(reasonFormSchema),
    defaultValues: { reason: '' },
  });
  React.useEffect(() => {
    if (open) form.reset({ reason: '' });
  }, [open, form]);
  const submit = form.handleSubmit(async ({ reason }) => {
    try {
      await onSubmit(reason);
      onClose();
    } catch (err) {
      showPlatformError(err, form);
    }
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !form.formState.isSubmitting && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form id={id} noValidate className="grid gap-4" onSubmit={submit}>
          {children}
          <Field
            label={t('platform.reason.label')}
            htmlFor={`${id}-reason`}
            error={form.formState.errors.reason?.message}
            hint={t('platform.reason.hint')}
            required
          >
            <Textarea rows={3} maxLength={255} {...form.register('reason')} />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={form.formState.isSubmitting}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form={id}
            variant={destructive ? 'destructive' : 'default'}
            loading={form.formState.isSubmitting}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Loading placeholder of a console page. */
export function PageSkeleton() {
  const { t } = useTranslation();
  return (
    <div className="grid gap-3" role="status" aria-label={t('common.loading')}>
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-32 w-full" />
      <Skeleton className="h-48 w-full" />
    </div>
  );
}

/** A section card with a title. */
export function Section({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Card className={cn('flex flex-col gap-3 p-4', className)}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          {description && <p className="text-muted-foreground mt-0.5 text-xs">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children}
    </Card>
  );
}
