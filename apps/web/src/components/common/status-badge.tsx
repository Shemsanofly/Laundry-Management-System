import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';

export function UserStatusBadge({
  status,
  locked,
}: {
  status: 'ACTIVE' | 'INVITED' | 'DISABLED';
  locked?: boolean;
}) {
  const { t } = useTranslation();
  if (locked) return <Badge variant="warning">{t('users.status.locked')}</Badge>;
  if (status === 'ACTIVE') return <Badge variant="success">{t('users.status.ACTIVE')}</Badge>;
  if (status === 'INVITED') return <Badge variant="info">{t('users.status.INVITED')}</Badge>;
  return <Badge variant="secondary">{t('users.status.DISABLED')}</Badge>;
}
