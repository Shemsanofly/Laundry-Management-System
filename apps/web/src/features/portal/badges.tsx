import type * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import type { CollectionRequestDto, ComplaintDto, DeliveryConfirmation } from './types';

type Variant = React.ComponentProps<typeof Badge>['variant'];

const REQUEST: Record<CollectionRequestDto['status'], Variant> = {
  REQUESTED: 'warning',
  SCHEDULED: 'success',
  DECLINED: 'destructive',
  CANCELLED: 'secondary',
};

export function RequestStatusBadge({ status }: { status: CollectionRequestDto['status'] }) {
  const { t } = useTranslation();
  return <Badge variant={REQUEST[status]}>{t(`requestStatus.${status}`)}</Badge>;
}

const COMPLAINT: Record<ComplaintDto['status'], Variant> = {
  OPEN: 'warning',
  IN_PROGRESS: 'info',
  RESOLVED: 'success',
  CLOSED: 'secondary',
};

export function ComplaintStatusBadge({ status }: { status: ComplaintDto['status'] }) {
  const { t } = useTranslation();
  return <Badge variant={COMPLAINT[status]}>{t(`complaintStatus.${status}`)}</Badge>;
}

export function ConfirmationBadge({ value }: { value: DeliveryConfirmation | null }) {
  const { t } = useTranslation();
  if (!value) return null;
  return (
    <Badge variant={value === 'CONFIRMED' ? 'success' : 'destructive'}>
      {t(`deliveryConfirmation.${value}`)}
    </Badge>
  );
}
