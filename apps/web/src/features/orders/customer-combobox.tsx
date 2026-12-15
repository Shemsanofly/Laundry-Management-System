import { CheckIcon, ChevronsUpDownIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useCustomerOptions } from '@/features/ops/queries';
import { useDebounce } from '@/hooks/use-debounce';
import { cn } from '@/lib/utils';

export interface CustomerChoice {
  id: string;
  code: string;
  name: string;
}

/** Searchable picker over the workspace's active customers (searched on the server). */
export function CustomerCombobox({
  value,
  onChange,
  placeholder,
  allowClear,
  id,
  className,
  ...aria
}: {
  value: CustomerChoice | null;
  onChange: (customer: CustomerChoice | null) => void;
  placeholder?: string;
  allowClear?: boolean;
  id?: string;
  className?: string;
  'aria-invalid'?: true;
  'aria-describedby'?: string;
  /** Needed when no form label names it (a combobox is not named by its text). */
  'aria-label'?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState('');
  const debounced = useDebounce(search.trim());
  const options = useCustomerOptions(debounced);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className={cn('w-full justify-between font-normal', className)}
          {...aria}
        >
          <span className={cn('truncate', !value && 'text-muted-foreground')}>
            {value
              ? [value.name, value.code].filter(Boolean).join(' · ')
              : (placeholder ?? t('orders.pickCustomer'))}
          </span>
          <ChevronsUpDownIcon className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput
            value={search}
            onValueChange={setSearch}
            placeholder={t('orders.searchCustomers')}
          />
          <CommandList>
            <CommandEmpty>
              {options.isFetching ? t('common.searching') : t('orders.noCustomers')}
            </CommandEmpty>
            <CommandGroup>
              {allowClear && value && (
                <CommandItem
                  value="__clear"
                  onSelect={() => {
                    onChange(null);
                    setOpen(false);
                  }}
                >
                  <span className="text-muted-foreground">{t('orders.anyCustomer')}</span>
                </CommandItem>
              )}
              {options.data?.map((c) => (
                <CommandItem
                  key={c.id}
                  value={c.id}
                  onSelect={() => {
                    onChange({ id: c.id, code: c.code, name: c.name });
                    setOpen(false);
                  }}
                >
                  <CheckIcon className={cn(value?.id === c.id ? 'opacity-100' : 'opacity-0')} />
                  <span className="truncate">{c.name}</span>
                  <span className="text-muted-foreground ml-auto text-xs">{c.code}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
