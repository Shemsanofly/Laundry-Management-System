import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useAuth } from '@/features/auth/auth-context';
import { setLanguage } from '@/i18n';
import { api, updateSessionProfile } from '@/lib/api';
import type { MeResponse } from '@linenflow/shared';

/** Switches the UI language immediately and persists it to the user's profile. */
export function useChangeLanguage() {
  const { session } = useAuth();
  const { t } = useTranslation();
  return (code: 'en' | 'sw') => {
    void setLanguage(code);
    if (session && session.user.locale !== code) {
      api<MeResponse>('/auth/me', { method: 'PATCH', body: { locale: code } })
        .then(updateSessionProfile)
        .catch(() => toast.error(t('errors.languageNotSaved')));
    }
  };
}
