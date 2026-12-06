import { CheckIcon, ChevronsUpDownIcon, XIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { FieldControlProps } from '@/components/common/form-field';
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

export interface CustomerOption {
  id: string;
  name: string;
  code: string;
}

/** Searchable customer picker (server-side search over active customers). */
export function CustomerCombobox({
  value,
  onChange,
  control,
  placeholder,
  clearable,
  disabled,
}: {
  value: CustomerOption | null;
  onChange: (c: CustomerOption | null) => void;
  control?: FieldControlProps;
  placeholder?: string;
  clearable?: boolean;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState('');
  const debounced = useDebounce(search.trim());
  const options = useCustomerOptions(debounced);

  return (
    <div className="flex gap-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            disabled={disabled}
            className="flex-1 justify-between font-normal"
            {...control}
          >
            <span className={cn('truncate', !value && 'text-muted-foreground')}>
              {value ? `${value.name} (${value.code})` : (placeholder ?? t('customers.pick'))}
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
              placeholder={t('customers.searchPlaceholder')}
            />
            <CommandList>
              <CommandEmpty>
                {options.isFetching ? t('common.searching') : t('customers.noMatches')}
              </CommandEmpty>
              <CommandGroup>
                {(options.data ?? []).map((c) => (
                  <CommandItem
                    key={c.id}
                    value={c.id}
                    onSelect={() => {
                      onChange({ id: c.id, name: c.name, code: c.code });
                      setOpen(false);
                    }}
                  >
                    <CheckIcon
                      className={cn('size-4', value?.id === c.id ? 'opacity-100' : 'opacity-0')}
                    />
                    <span className="truncate">{c.name}</span>
                    <span className="text-muted-foreground ml-auto font-mono text-xs">
                      {c.code}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {clearable && value && !disabled && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t('customers.clearPick')}
          onClick={() => onChange(null)}
        >
          <XIcon />
        </Button>
      )}
    </div>
  );
}
