import { useTranslation } from 'react-i18next';
import { PageHeader } from '@/components/common/page-header';
import { StatementView } from '@/features/finance/statement-view';
import { portalKeys } from './queries';

/** The customer's own account statement. */
export function PortalStatementPage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader
        title={t('portal.statement.title')}
        description={t('portal.statement.description')}
      />
      <StatementView path="/portal/statement" queryKey={portalKeys.statement} />
    </>
  );
}
