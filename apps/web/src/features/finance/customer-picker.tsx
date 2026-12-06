import type { CustomerSummaryDto } from '@linenflow/shared';
import { CheckIcon, ChevronsUpDownIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useCustomerOptions } from '@/features/ops/queries';
import { useDebounce } from '@/hooks/use-debounce';
import { cn } from '@/lib/utils';

export interface CustomerRef {
  id: string;
  code: string;
  name: string;
  currency: string;
}

/** Searchable customer picker backed by the server (active customers only). */
export function CustomerPicker({
  value,
  onChange,
  disabled,
  placeholder,
  id,
  className,
  invalid,
  describedBy,
}: {
  value: CustomerRef | null;
  onChange: (customer: CustomerRef | null) => void;
  disabled?: boolean;
  placeholder?: string;
  id?: string;
  className?: string;
  invalid?: boolean;
  describedBy?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState('');
  const debounced = useDebounce(search.trim());
  const options = useCustomerOptions(debounced);

  const pick = (c: CustomerSummaryDto) => {
    onChange({ id: c.id, code: c.code, name: c.name, currency: c.currency });
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          disabled={disabled}
          className={cn('w-full justify-between font-normal', className)}
        >
          <span className={cn('truncate', !value && 'text-muted-foreground')}>
            {value
              ? value.name
                ? `${value.name} · ${value.code}`
                : t('invoices.selectedCustomer')
              : (placeholder ?? t('invoices.pickCustomer'))}
          </span>
          <ChevronsUpDownIcon className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput
            value={search}
            onValueChange={setSearch}
            placeholder={t('invoices.searchCustomers')}
          />
          <CommandList>
            <CommandEmpty>
              {options.isFetching ? t('common.searching') : t('invoices.noCustomers')}
            </CommandEmpty>
            {options.data?.map((c) => (
              <CommandItem key={c.id} value={c.id} onSelect={() => pick(c)}>
                <CheckIcon className={cn(value?.id === c.id ? 'opacity-100' : 'opacity-0')} />
                <span className="flex-1 truncate">{c.name}</span>
                <span className="text-muted-foreground text-xs">
                  {c.code} · {c.currency}
                </span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
