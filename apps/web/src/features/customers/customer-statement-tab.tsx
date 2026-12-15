import type { CustomerDto, StatementEntryType } from '@linenflow/shared';
import { LockIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { EmptyState } from '@/components/common/states';
import { Card } from '@/components/ui/card';
import { useAuth } from '@/features/auth/auth-context';
import { StatementView } from '@/features/finance/statement-view';
import { opsKeys } from '@/features/ops/queries';

/** Where each kind of statement entry opens in the workspace. */
function linkFor(type: StatementEntryType, id: string): string | null {
  switch (type) {
    case 'INVOICE':
    case 'INVOICE_VOID':
      return `/invoices/${id}`;
    case 'CREDIT_NOTE':
    case 'CREDIT_NOTE_VOID':
      return `/credit-notes/${id}`;
    case 'PAYMENT':
    case 'PAYMENT_VOID':
      return `/payments?payment=${id}`;
  }
}

export function CustomerStatementTab({ customer }: { customer: CustomerDto }) {
  const { t } = useTranslation();
  const { session } = useAuth();
  // The API refuses statements to users limited to some branches (payments are not per branch).
  if (session && !session.user.allBranches) {
    return (
      <Card>
        <EmptyState
          icon={LockIcon}
          title={t('statements.allBranchesTitle')}
          description={t('statements.allBranchesDescription')}
        />
      </Card>
    );
  }
  return (
    <StatementView
      path={`/customers/${customer.id}/statement`}
      queryKey={opsKeys.customerStatement(customer.id)}
      linkFor={linkFor}
    />
  );
}
