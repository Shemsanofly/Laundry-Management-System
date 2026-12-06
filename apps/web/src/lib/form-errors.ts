import type { FieldValues, Path, UseFormReturn } from 'react-hook-form';
import { toast } from 'sonner';
import i18n from '@/i18n';
import { ApiError } from './api';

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
      toast.error(
        error.message,
        error.requestId
          ? { description: i18n.t('errors.reference', { id: error.requestId.slice(0, 8) }) }
          : undefined,
      );
    return;
  }
  toast.error(i18n.t('errors.generic'));
}
