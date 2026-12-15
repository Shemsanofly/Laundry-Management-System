import { zodResolver } from '@hookform/resolvers/zod';
import { voidSchema } from '@linenflow/shared';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import type { z } from 'zod';
import { Field } from '@/components/common/form-field';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { showApiError } from '@/lib/form-errors';

type Values = z.input<typeof voidSchema>;

/** Asks for the reason of a void; the dialog stays open while the request runs or fails. */
export function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  label,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: React.ReactNode;
  confirmLabel: string;
  /** The field's label; defaults to "Reason". */
  label?: string;
  onConfirm: (reason: string) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const form = useForm<Values>({
    resolver: zodResolver(voidSchema),
    defaultValues: { reason: '' },
  });
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    if (open) form.reset({ reason: '' });
  }, [open, form]);

  const submit = form.handleSubmit(async ({ reason }) => {
    setBusy(true);
    try {
      await onConfirm(reason);
      onOpenChange(false);
    } catch (err) {
      showApiError(err, form);
    } finally {
      setBusy(false);
    }
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form id="reason-form" noValidate onSubmit={submit}>
          <Field
            label={label ?? t('invoices.voidReason')}
            htmlFor="void-reason"
            error={form.formState.errors.reason?.message}
            required
          >
            <Textarea rows={3} {...form.register('reason')} />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="reason-form" variant="destructive" loading={busy}>
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
