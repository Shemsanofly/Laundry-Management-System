import type { FieldValues, Path, UseFormReturn } from 'react-hook-form';
import { toast } from 'sonner';
import { BILLING_PATH, isBillingErrorCode } from '@/features/auth/subscription';
import i18n from '@/i18n';
import { ApiError, getSessionSnapshot } from './api';

/** "Open Billing" on plan and subscription errors, for people who may open the Billing page. */
function billingAction(error: ApiError) {
  if (!isBillingErrorCode(error.code)) return undefined;
  const me = getSessionSnapshot();
  if (me?.user.role.audience !== 'STAFF' || !me.user.permissions.includes('settings.view'))
    return undefined;
  return {
    label: i18n.t('billing.openBilling'),
    // Loaded on click: the router imports every page, and pages import this module.
    onClick: () => void import('@/router').then(({ router }) => router.navigate(BILLING_PATH)),
  };
}

/**
 * Maps API validation details onto form fields. Falls back to a toast for errors that do not
 * belong to a specific field. Returns true when something was shown.
 */
export function showApiError<T extends FieldValues>(
  error: unknown,
  form?: UseFormReturn<T>,
  fieldMap: Record<string, Path<T>> = {},
): void {
  if (error instanceof ApiError) {
    let mapped = false;
    if (form) {
      const fields = Object.keys(form.getValues());
      for (const d of error.details) {
        const key = (fieldMap[d.path] ?? d.path.split('.')[0]) as Path<T>;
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
        action: billingAction(error),
      });
    return;
  }
  toast.error(i18n.t('errors.generic'));
}
