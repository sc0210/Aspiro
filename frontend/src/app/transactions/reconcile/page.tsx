'use client';

import { useTranslation } from 'react-i18next';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { PageHeader } from '@/components/layout/PageHeader';
import { CashCheck } from '@/components/transactions/CashCheck';
import { useAppMode } from '@/hooks/useAppMode';

export default function ReconcilePage() {
  const { t } = useTranslation('transactions');
  const { isDemo, user, isLoading } = useAppMode();
  const identity = isDemo ? 'demo' : user?.id;
  return (
    <DashboardLayout>
      <div className="mx-auto max-w-3xl space-y-4 py-2 sm:py-4">
        <PageHeader variant="flat" title={t('cashCheck.title')} subtitle={t('cashCheck.subtitle')} backHref="/transactions" backLabel={t('form.backToList')} />
        {/* Keyed by account: the balances typed here belong to one person. */}
        {!isLoading && identity && <CashCheck key={identity} storageKey={`aspiro-cash-check:${identity}`} />}
      </div>
    </DashboardLayout>
  );
}
