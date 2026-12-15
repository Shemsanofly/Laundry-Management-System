import {
  CheckIcon,
  LanguagesIcon,
  LaptopIcon,
  LifeBuoyIcon,
  LogOutIcon,
  MoonIcon,
  SunIcon,
  UserIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAuth } from '@/features/auth/auth-context';
import { LANGUAGES } from '@/i18n';
import { useTheme, type Theme } from '@/lib/theme';
import { initials } from '@/lib/utils';
import { useChangeLanguage } from '@/features/profile/use-change-language';

/** `profileHref`: the profile page (the portal has its own); `subtitle` replaces the role line. */
export function UserMenu({
  profileHref = '/profile',
  subtitle,
}: { profileHref?: string; subtitle?: string } = {}) {
  const { t, i18n } = useTranslation();
  const { session, logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const changeLanguage = useChangeLanguage();
  const navigate = useNavigate();
  if (!session) return null;
  const { user } = session;
  const themes: { value: Theme; label: string; icon: typeof SunIcon }[] = [
    { value: 'light', label: t('theme.light'), icon: SunIcon },
    { value: 'dark', label: t('theme.dark'), icon: MoonIcon },
    { value: 'system', label: t('theme.system'), icon: LaptopIcon },
  ];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="focus-visible:ring-ring/40 flex items-center gap-2 rounded-full p-0.5 outline-none focus-visible:ring-[3px]"
        >
          <span className="sr-only">{t('nav.userMenu')}</span>
          <Avatar aria-hidden>
            {user.avatarUrl && <AvatarImage src={user.avatarUrl} alt="" />}
            <AvatarFallback>{initials(user.name)}</AvatarFallback>
          </Avatar>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="font-normal">
          <p className="text-foreground truncate text-sm font-medium">{user.name}</p>
          <p className="truncate text-xs">{user.email}</p>
          <p className="text-primary mt-1 truncate text-xs">{subtitle ?? user.role.name}</p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void navigate(profileHref)}>
          <UserIcon /> {t('nav.profile')}
        </DropdownMenuItem>
        {user.role.audience === 'STAFF' && (
          <DropdownMenuItem onSelect={() => void navigate('/support')}>
            <LifeBuoyIcon /> {t('nav.support')}
          </DropdownMenuItem>
        )}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <SunIcon className="text-muted-foreground size-4" /> {t('theme.label')}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {themes.map((th) => (
              <DropdownMenuItem key={th.value} onSelect={() => setTheme(th.value)}>
                <th.icon /> {th.label}
                {theme === th.value && <CheckIcon className="ml-auto" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <LanguagesIcon className="text-muted-foreground size-4" /> {t('language.label')}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {LANGUAGES.map((l) => (
              <DropdownMenuItem key={l.code} onSelect={() => changeLanguage(l.code)}>
                {l.label}
                {i18n.language === l.code && <CheckIcon className="ml-auto" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onSelect={() =>
            void logout().then(
              () => navigate('/login'),
              () => toast.error(t('errors.generic')),
            )
          }
        >
          <LogOutIcon /> {t('auth.signOut')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
