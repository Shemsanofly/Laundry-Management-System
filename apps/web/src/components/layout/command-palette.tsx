import { useQuery } from '@tanstack/react-query';
import {
  Building2Icon,
  LanguagesIcon,
  LaptopIcon,
  LogOutIcon,
  MoonIcon,
  ShieldCheckIcon,
  SunIcon,
  UserIcon,
  UserRoundIcon,
} from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from '@/components/ui/command';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useAuth } from '@/features/auth/auth-context';
import { useChangeLanguage } from '@/features/profile/use-change-language';
import { useDebounce } from '@/hooks/use-debounce';
import { api } from '@/lib/api';
import { useTheme } from '@/lib/theme';
import type { SearchHit } from '@/lib/types';
import { visibleNav } from './nav';
import { useNavConditions } from './use-nav-conditions';

const HIT_ICONS: Record<string, typeof UserIcon> = {
  user: UserRoundIcon,
  branch: Building2Icon,
  role: ShieldCheckIcon,
};

export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { canAny, logout } = useAuth();
  const navConditions = useNavConditions();
  const { setTheme } = useTheme();
  const changeLanguage = useChangeLanguage();
  const [query, setQuery] = React.useState('');
  const q = useDebounce(query.trim(), 250);

  React.useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const search = useQuery({
    queryKey: ['search', q],
    queryFn: ({ signal }) => api<{ results: SearchHit[] }>('/search', { query: { q }, signal }),
    enabled: open && q.length >= 2,
    staleTime: 10_000,
  });

  const run = (fn: () => void) => {
    onOpenChange(false);
    fn();
  };
  const matches = (label: string) =>
    !query || label.toLowerCase().includes(query.trim().toLowerCase());
  const pages = visibleNav(canAny, navConditions)
    .flatMap((g) => g.items)
    .filter((i) => matches(t(i.labelKey)));
  const actions = [
    {
      id: 'profile',
      label: t('nav.profile'),
      icon: UserIcon,
      run: () => void navigate('/profile'),
    },
    { id: 'light', label: t('command.themeLight'), icon: SunIcon, run: () => setTheme('light') },
    { id: 'dark', label: t('command.themeDark'), icon: MoonIcon, run: () => setTheme('dark') },
    {
      id: 'system',
      label: t('command.themeSystem'),
      icon: LaptopIcon,
      run: () => setTheme('system'),
    },
    {
      id: 'en',
      label: t('command.languageEn'),
      icon: LanguagesIcon,
      run: () => changeLanguage('en'),
    },
    {
      id: 'sw',
      label: t('command.languageSw'),
      icon: LanguagesIcon,
      run: () => changeLanguage('sw'),
    },
    {
      id: 'logout',
      label: t('auth.signOut'),
      icon: LogOutIcon,
      run: () => void logout().then(() => navigate('/login')),
    },
  ].filter((a) => matches(a.label));
  const hits = q.length >= 2 ? (search.data?.results ?? []) : [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="top-[18%] max-w-xl translate-y-0 overflow-hidden p-0" hideClose>
        <DialogTitle className="sr-only">{t('command.title')}</DialogTitle>
        <DialogDescription className="sr-only">{t('command.description')}</DialogDescription>
        <Command shouldFilter={false} loop>
          <CommandInput
            placeholder={t('command.placeholder')}
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            {!pages.length && !actions.length && !hits.length && (
              <CommandEmpty>
                {search.isFetching ? t('common.searching') : t('command.noResults')}
              </CommandEmpty>
            )}
            {hits.length > 0 && (
              <CommandGroup heading={t('command.results')}>
                {hits.map((h) => {
                  const Icon = HIT_ICONS[h.type] ?? UserIcon;
                  return (
                    <CommandItem
                      key={`${h.type}-${h.id}`}
                      value={`${h.type}-${h.id}`}
                      onSelect={() => run(() => void navigate(h.url))}
                    >
                      <Icon />
                      <span className="truncate">{h.title}</span>
                      {h.subtitle && (
                        <span className="text-muted-foreground truncate text-xs">{h.subtitle}</span>
                      )}
                      <CommandShortcut>{t(`command.type.${h.type}`)}</CommandShortcut>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            )}
            {pages.length > 0 && (
              <CommandGroup heading={t('command.pages')}>
                {pages.map((p) => (
                  <CommandItem
                    key={p.to}
                    value={`page-${p.to}`}
                    onSelect={() => run(() => void navigate(p.to))}
                  >
                    <p.icon />
                    {t(p.labelKey)}
                    {p.shortcut && <CommandShortcut>{p.shortcut}</CommandShortcut>}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {actions.length > 0 && (
              <CommandGroup heading={t('command.actions')}>
                {actions.map((a) => (
                  <CommandItem key={a.id} value={`action-${a.id}`} onSelect={() => run(a.run)}>
                    <a.icon />
                    {a.label}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
