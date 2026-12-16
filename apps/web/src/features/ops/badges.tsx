import type {
  ContractStatus,
  CreditNoteStatus,
  DiscrepancyStatus,
  InvoiceStatus,
  OrderPriority,
  OrderStatus,
  QuotationStatus,
  RecurringInvoiceStatus,
  RecurringRunStatus,
  RunStatus,
  StopStatus,
} from '@linenflow/shared';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';

type Variant = 'default' | 'secondary' | 'outline' | 'success' | 'warning' | 'destructive' | 'info';

const ORDER_VARIANT: Record<OrderStatus, Variant> = {
  SCHEDULED_COLLECTION: 'info',
  COLLECTED: 'info',
  RECEIVED: 'default',
  COUNTED_SORTED: 'default',
  WASHING: 'default',
  DRYING: 'default',
  IRONING: 'default',
  QUALITY_CONTROL: 'default',
  REWASH_REQUIRED: 'warning',
  PACKING: 'default',
  READY_FOR_DELIVERY: 'success',
  OUT_FOR_DELIVERY: 'info',
  PARTIALLY_DELIVERED: 'warning',
  DELIVERED: 'success',
  COMPLETED: 'secondary',
  ON_HOLD: 'warning',
  CANCELLED: 'destructive',
};

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const { t } = useTranslation();
  return <Badge variant={ORDER_VARIANT[status] ?? 'outline'}>{t(`orderStatus.${status}`)}</Badge>;
}

export function PriorityBadge({ priority }: { priority: OrderPriority }) {
  const { t } = useTranslation();
  if (priority === 'NORMAL') return null;
  return (
    <Badge variant={priority === 'URGENT' ? 'destructive' : 'warning'}>
      {t(`orderPriority.${priority}`)}
    </Badge>
  );
}

const INVOICE_VARIANT: Record<InvoiceStatus, Variant> = {
  DRAFT: 'secondary',
  ISSUED: 'info',
  PARTIALLY_PAID: 'warning',
  PAID: 'success',
  CREDITED: 'secondary',
  VOID: 'destructive',
};

export function InvoiceStatusBadge({
  status,
  overdue,
}: {
  status: InvoiceStatus;
  overdue?: boolean;
}) {
  const { t } = useTranslation();
  if (overdue && (status === 'ISSUED' || status === 'PARTIALLY_PAID'))
    return <Badge variant="destructive">{t('invoiceStatus.OVERDUE')}</Badge>;
  return <Badge variant={INVOICE_VARIANT[status]}>{t(`invoiceStatus.${status}`)}</Badge>;
}

export function CreditNoteStatusBadge({ status }: { status: CreditNoteStatus }) {
  const { t } = useTranslation();
  return (
    <Badge variant={status === 'VOID' ? 'destructive' : 'info'}>
      {t(`creditNoteStatus.${status}`)}
    </Badge>
  );
}

const QUOTATION_VARIANT: Record<QuotationStatus, Variant> = {
  DRAFT: 'secondary',
  SENT: 'info',
  ACCEPTED: 'success',
  DECLINED: 'destructive',
  CANCELLED: 'outline',
};

/** A sent quotation past its validity date shows as expired (the stored status stays SENT). */
export function QuotationStatusBadge({
  status,
  expired,
}: {
  status: QuotationStatus;
  expired?: boolean;
}) {
  const { t } = useTranslation();
  if (expired && status === 'SENT')
    return <Badge variant="warning">{t('quotationStatus.EXPIRED')}</Badge>;
  return <Badge variant={QUOTATION_VARIANT[status]}>{t(`quotationStatus.${status}`)}</Badge>;
}

const RUN_VARIANT: Record<RunStatus, Variant> = {
  PLANNED: 'info',
  IN_PROGRESS: 'warning',
  COMPLETED: 'success',
  CANCELLED: 'destructive',
};

export function RunStatusBadge({ status }: { status: RunStatus }) {
  const { t } = useTranslation();
  return <Badge variant={RUN_VARIANT[status]}>{t(`runStatus.${status}`)}</Badge>;
}

const STOP_VARIANT: Record<StopStatus, Variant> = {
  PENDING: 'secondary',
  COMPLETED: 'success',
  FAILED: 'destructive',
};

export function StopStatusBadge({ status }: { status: StopStatus }) {
  const { t } = useTranslation();
  return <Badge variant={STOP_VARIANT[status]}>{t(`stopStatus.${status}`)}</Badge>;
}

const CONTRACT_VARIANT: Record<ContractStatus, Variant> = {
  DRAFT: 'secondary',
  ACTIVE: 'success',
  EXPIRED: 'outline',
  TERMINATED: 'destructive',
};

export function ContractStatusBadge({ status }: { status: ContractStatus }) {
  const { t } = useTranslation();
  return <Badge variant={CONTRACT_VARIANT[status]}>{t(`contractStatus.${status}`)}</Badge>;
}

const DISCREPANCY_VARIANT: Record<DiscrepancyStatus, Variant> = {
  OPEN: 'warning',
  RESOLVED: 'success',
  WRITTEN_OFF: 'secondary',
};

export function DiscrepancyStatusBadge({ status }: { status: DiscrepancyStatus }) {
  const { t } = useTranslation();
  return <Badge variant={DISCREPANCY_VARIANT[status]}>{t(`discrepancyStatus.${status}`)}</Badge>;
}

const RECURRING_VARIANT: Record<RecurringInvoiceStatus, Variant> = {
  ACTIVE: 'success',
  PAUSED: 'warning',
  ENDED: 'outline',
};

export function RecurringStatusBadge({ status }: { status: RecurringInvoiceStatus }) {
  const { t } = useTranslation();
  return <Badge variant={RECURRING_VARIANT[status]}>{t(`recurringStatus.${status}`)}</Badge>;
}

const RECURRING_RUN_VARIANT: Record<RecurringRunStatus, Variant> = {
  CREATED: 'info',
  ISSUED: 'success',
  SKIPPED: 'secondary',
  FAILED: 'destructive',
};

export function RecurringRunBadge({ status }: { status: RecurringRunStatus }) {
  const { t } = useTranslation();
  return <Badge variant={RECURRING_RUN_VARIANT[status]}>{t(`recurringRunStatus.${status}`)}</Badge>;
}
