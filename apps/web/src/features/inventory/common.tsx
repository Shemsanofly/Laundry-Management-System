/** Pickers, badges and formatters shared by the inventory, purchasing and expense screens. */
import { zodResolver } from '@hookform/resolvers/zod';
import type {
  ExpenseStatus,
  InventoryItemDto,
  PurchaseOrderStatus,
  StockUnit,
  SupplierDto,
} from '@linenflow/shared';
import { CheckIcon, ChevronsUpDownIcon, XIcon } from 'lucide-react';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { Field, type FieldControlProps } from '@/components/common/form-field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useDebounce } from '@/hooks/use-debounce';
import { showApiError } from '@/lib/form-errors';
import { cn } from '@/lib/utils';
import { useBranchOptions, useItemOptions, useSupplierOptions } from './queries';

/** Sentinel for "no filter" in Select inputs (Radix does not allow an empty value). */
export const ALL = '__all';

type Variant = 'default' | 'secondary' | 'outline' | 'success' | 'warning' | 'destructive' | 'info';

// ── Formatting ────────────────────────────────────────────────────────────

function intlLocale(language: string) {
  return language === 'sw' ? 'sw-TZ' : 'en-US';
}

/** Quantities (3 decimals) and unit costs (4 decimals) need more precision than money. */
export function useInventoryFormat() {
  const { t, i18n } = useTranslation();
  return React.useMemo(() => {
    const locale = intlLocale(i18n.language);
    const qtyFmt = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
    const costFmt = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: 'TZS',
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    });
    const qty = (v: string | number) => qtyFmt.format(Number(v));
    return {
      qty,
      /** "12.5 kg" — signed quantities keep their sign. */
      qtyUnit: (v: string | number, unit: StockUnit) =>
        t(`inventory.unitValue.${unit}`, { value: qty(v) }),
      signedQty: (v: string | number, unit: StockUnit) => {
        const n = Number(v);
        const text = t(`inventory.unitValue.${unit}`, { value: qtyFmt.format(Math.abs(n)) });
        return n > 0 ? `+${text}` : n < 0 ? `−${text}` : text;
      },
      unitCost: (v: string | number) => costFmt.format(Number(v)),
    };
  }, [t, i18n.language]);
}

// ── Badges ────────────────────────────────────────────────────────────────

const PO_VARIANT: Record<PurchaseOrderStatus, Variant> = {
  DRAFT: 'secondary',
  APPROVED: 'info',
  PARTIALLY_RECEIVED: 'warning',
  RECEIVED: 'success',
  CLOSED: 'outline',
  CANCELLED: 'destructive',
};

export function PoStatusBadge({ status }: { status: PurchaseOrderStatus }) {
  const { t } = useTranslation();
  return <Badge variant={PO_VARIANT[status]}>{t(`purchaseOrders.status.${status}`)}</Badge>;
}

const EXPENSE_VARIANT: Record<ExpenseStatus, Variant> = {
  PENDING: 'warning',
  APPROVED: 'success',
  REJECTED: 'destructive',
};

export function ExpenseStatusBadge({ status }: { status: ExpenseStatus }) {
  const { t } = useTranslation();
  return <Badge variant={EXPENSE_VARIANT[status]}>{t(`expenses.status.${status}`)}</Badge>;
}

export function LowStockBadge() {
  const { t } = useTranslation();
  return <Badge variant="warning">{t('inventory.stock.low')}</Badge>;
}

// ── Branch select ─────────────────────────────────────────────────────────

/**
 * Branches the user can see. With `allLabel`, an extra first option stands for "no branch"
 * (all branches in a filter, workspace-wide on an expense) and maps to `null`.
 */
export function BranchSelect({
  value,
  onChange,
  control,
  allLabel,
  exclude,
  disabled,
  className,
  ariaLabel,
}: {
  value: string | null | undefined;
  onChange: (id: string | null) => void;
  control?: FieldControlProps;
  allLabel?: string;
  exclude?: string | null;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
}) {
  const { t } = useTranslation();
  const branches = useBranchOptions();
  const options = (branches.data ?? []).filter((b) => b.id !== exclude);
  return (
    <Select
      value={value ?? (allLabel ? ALL : '')}
      onValueChange={(v) => onChange(v === ALL ? null : v)}
      disabled={disabled}
    >
      <SelectTrigger className={className} aria-label={ariaLabel} {...control}>
        <SelectValue placeholder={t('inventory.pickBranch')} />
      </SelectTrigger>
      <SelectContent>
        {allLabel && <SelectItem value={ALL}>{allLabel}</SelectItem>}
        {options.map((b) => (
          <SelectItem key={b.id} value={b.id}>
            {b.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// ── Searchable pickers ────────────────────────────────────────────────────

interface Option {
  id: string;
  label: string;
  hint?: string;
}

function SearchCombobox<T>({
  value,
  onChange,
  control,
  placeholder,
  searchPlaceholder,
  noMatches,
  clearLabel,
  useOptions,
  toOption,
  disabled,
  invalid,
}: {
  value: Option | null;
  onChange: (row: T | null) => void;
  control?: FieldControlProps;
  placeholder: string;
  searchPlaceholder: string;
  noMatches: string;
  /** Shows a clear button when set. */
  clearLabel?: string;
  useOptions: (search: string, enabled: boolean) => { data?: T[]; isFetching: boolean };
  toOption: (row: T) => Option;
  disabled?: boolean;
  invalid?: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState('');
  const debounced = useDebounce(search.trim());
  const options = useOptions(debounced, open);
  const rows = options.data ?? [];
  return (
    <div className="flex min-w-0 gap-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            disabled={disabled}
            aria-invalid={invalid || undefined}
            className="min-w-0 flex-1 justify-between font-normal"
            {...control}
          >
            <span className={cn('truncate', !value && 'text-muted-foreground')}>
              {value ? value.label : placeholder}
            </span>
            <ChevronsUpDownIcon className="opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          className="w-[var(--radix-popover-trigger-width)] min-w-72 p-0"
          align="start"
        >
          <Command shouldFilter={false}>
            <CommandInput
              value={search}
              onValueChange={setSearch}
              placeholder={searchPlaceholder}
            />
            <CommandList>
              <CommandEmpty>{options.isFetching ? t('common.searching') : noMatches}</CommandEmpty>
              <CommandGroup>
                {rows.map((row) => {
                  const o = toOption(row);
                  return (
                    <CommandItem
                      key={o.id}
                      value={o.id}
                      onSelect={() => {
                        onChange(row);
                        setOpen(false);
                      }}
                    >
                      <CheckIcon
                        className={cn('size-4', value?.id === o.id ? 'opacity-100' : 'opacity-0')}
                      />
                      <span className="truncate">{o.label}</span>
                      {o.hint && (
                        <span className="text-muted-foreground ml-auto font-mono text-xs">
                          {o.hint}
                        </span>
                      )}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {clearLabel && value && !disabled && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={clearLabel}
          onClick={() => onChange(null)}
        >
          <XIcon />
        </Button>
      )}
    </div>
  );
}

export interface ItemRef {
  id: string;
  sku: string;
  name: string;
  unit: StockUnit;
}

export function ItemCombobox({
  value,
  onChange,
  control,
  clearable,
  disabled,
  invalid,
  placeholder,
}: {
  value: ItemRef | null;
  onChange: (item: ItemRef | null) => void;
  control?: FieldControlProps;
  clearable?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  placeholder?: string;
}) {
  const { t } = useTranslation();
  return (
    <SearchCombobox<InventoryItemDto>
      value={value ? { id: value.id, label: `${value.name} (${value.sku})` } : null}
      onChange={(i) => onChange(i ? { id: i.id, sku: i.sku, name: i.name, unit: i.unit } : null)}
      control={control}
      placeholder={placeholder ?? t('inventory.pickItem')}
      searchPlaceholder={t('inventory.items.searchPlaceholder')}
      noMatches={t('inventory.items.noMatches')}
      clearLabel={clearable ? t('inventory.clearItem') : undefined}
      useOptions={useItemOptions}
      toOption={(i) => ({ id: i.id, label: i.name, hint: i.sku })}
      disabled={disabled}
      invalid={invalid}
    />
  );
}

export interface SupplierRef {
  id: string;
  code: string;
  name: string;
}

export function SupplierCombobox({
  value,
  onChange,
  control,
  clearable,
  disabled,
  invalid,
  placeholder,
}: {
  value: SupplierRef | null;
  onChange: (s: SupplierRef | null) => void;
  control?: FieldControlProps;
  clearable?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  placeholder?: string;
}) {
  const { t } = useTranslation();
  return (
    <SearchCombobox<SupplierDto>
      value={value ? { id: value.id, label: `${value.name} (${value.code})` } : null}
      onChange={(s) => onChange(s ? { id: s.id, code: s.code, name: s.name } : null)}
      control={control}
      placeholder={placeholder ?? t('suppliers.pick')}
      searchPlaceholder={t('suppliers.searchPlaceholder')}
      noMatches={t('suppliers.noMatches')}
      clearLabel={clearable ? t('suppliers.clearPick') : undefined}
      useOptions={useSupplierOptions}
      toOption={(s) => ({ id: s.id, label: s.name, hint: s.code })}
      disabled={disabled}
      invalid={invalid}
    />
  );
}

// ── Reason dialog ─────────────────────────────────────────────────────────

const reasonForm = z.object({ reason: z.string().trim().min(3).max(255) });

/** Asks for a reason (rejecting an expense, cancelling an order); stays open while it runs. */
export function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  label,
  confirmLabel,
  destructive,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: React.ReactNode;
  label: string;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: (reason: string) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const form = useForm<z.input<typeof reasonForm>>({
    resolver: zodResolver(reasonForm),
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
        <form id="inv-reason-form" noValidate onSubmit={submit}>
          <Field
            label={label}
            htmlFor="inv-reason"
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
          <Button
            type="submit"
            form="inv-reason-form"
            variant={destructive ? 'destructive' : 'default'}
            loading={busy}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Trims a decimal input; an empty field becomes null. */
export const decimalOrNull = (v: string | null | undefined) =>
  v == null || String(v).trim() === '' ? null : String(v).trim();
