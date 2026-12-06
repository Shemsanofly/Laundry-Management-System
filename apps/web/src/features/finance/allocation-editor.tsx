import type { InvoiceSummaryDto } from '@linenflow/shared';
import { WandSparklesIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useFormatters } from '@/hooks/use-formatters';
import { cn } from '@/lib/utils';
import { checkAllocations, autoAllocate, type AllocationValues } from './allocation';
import { dateOnlyAsInstant, fromMinor } from './money';

/** Table of a customer's open invoices with an amount to apply to each. */
export function AllocationEditor({
  invoices,
  values,
  onChange,
  availableMinor,
  currency,
  loading,
}: {
  invoices: InvoiceSummaryDto[];
  values: AllocationValues;
  onChange: (values: AllocationValues) => void;
  /** Money that can be applied; null while the payment amount is not valid yet. */
  availableMinor: number | null;
  currency: string;
  loading?: boolean;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  const check = checkAllocations(values, invoices, availableMinor);
  const remaining = availableMinor === null ? null : availableMinor - check.totalMinor;

  if (loading) {
    return <p className="text-muted-foreground text-sm">{t('common.loading')}</p>;
  }
  if (!invoices.length) {
    return <p className="text-muted-foreground text-sm">{t('payments.noOpenInvoices')}</p>;
  }

  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-muted-foreground text-xs">{t('payments.allocationHint')}</p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!availableMinor}
          onClick={() => onChange(autoAllocate(invoices, availableMinor ?? 0))}
        >
          <WandSparklesIcon /> {t('payments.autoAllocate')}
        </Button>
      </div>
      <div className="overflow-hidden rounded-lg border">
        <Table>
          <TableHeader className="bg-muted/40">
            <TableRow className="hover:bg-transparent">
              <TableHead>{t('invoices.fields.number')}</TableHead>
              <TableHead>{t('invoices.fields.dueDate')}</TableHead>
              <TableHead className="text-right">{t('invoices.fields.balance')}</TableHead>
              <TableHead className="w-36 text-right">{t('payments.apply')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {invoices.map((inv) => {
              const error = check.rowErrors[inv.id];
              return (
                <TableRow key={inv.id} className="hover:bg-transparent">
                  <TableCell className="font-medium">
                    {inv.invoiceNumber}
                    {inv.isOverdue && (
                      <span className="text-destructive ml-1.5 text-xs">
                        {t('invoiceStatus.OVERDUE')}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground tabular">
                    {f.date(dateOnlyAsInstant(inv.dueDate))}
                  </TableCell>
                  <TableCell className="tabular text-right">
                    {f.money(inv.balance, inv.currency)}
                  </TableCell>
                  <TableCell className="text-right">
                    <Input
                      inputMode="decimal"
                      aria-label={t('payments.applyTo', { number: inv.invoiceNumber ?? '' })}
                      aria-invalid={error ? true : undefined}
                      className="tabular h-8 text-right"
                      value={values[inv.id] ?? ''}
                      placeholder="0"
                      onChange={(e) => onChange({ ...values, [inv.id]: e.target.value })}
                    />
                    {error && (
                      <p className="text-destructive mt-1 text-xs">
                        {error === 'invalid'
                          ? t('payments.invalidAmount')
                          : t('payments.overBalance')}
                      </p>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">{t('payments.totalApplied')}</dt>
        <dd className="tabular text-right font-medium">
          {f.money(fromMinor(check.totalMinor), currency)}
        </dd>
        {remaining !== null && (
          <>
            <dt className="text-muted-foreground">{t('payments.leftAsCredit')}</dt>
            <dd
              className={cn('tabular text-right font-medium', remaining < 0 && 'text-destructive')}
            >
              {f.money(fromMinor(Math.max(remaining, 0)), currency)}
            </dd>
          </>
        )}
      </dl>
      {check.overAvailable && (
        <p className="text-destructive text-sm" role="alert">
          {t('payments.overAmount')}
        </p>
      )}
    </div>
  );
}
