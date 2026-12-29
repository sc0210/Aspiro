'use client';

import { useTranslation } from 'react-i18next';
import { BudgetPage } from '@/components/budget/BudgetPage';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { PageHeader } from '@/components/layout/PageHeader';

export default function Page() {
  const { t } = useTranslation('common');
  return (
    <DashboardLayout>
      <div className="mx-auto max-w-3xl space-y-4 xl:max-w-7xl py-2 sm:py-4">
        <PageHeader variant="flat" title={t('navigation.budget')} subtitle={t('budget.subtitle')} />
        <BudgetPage />
      </div>
    </DashboardLayout>
  );
}
