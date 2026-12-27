'use client';

import Link from 'next/link';
import { useTranslation } from 'react-i18next';
import { useGoalSpending } from '@/hooks/useGoals';
import { usePrivacy } from '@/contexts/PrivacyContext';
import { editHrefFor } from '@/lib/transactions/returnTo';
import { formatCashAmount } from '@/utils/formatters';

/** The expenses paid from a goal, each opening its entry: the way to undo one recorded here by mistake. */
export function GoalSpendingList({ goalId }: { goalId: string }) {
  const { t } = useTranslation(['goals']);
  const { isValueVisible } = usePrivacy();
  const { data, isError } = useGoalSpending(goalId);
  // A failed refresh keeps the rows already loaded.
  const failed = isError && !data;
  const rows = data ?? [];
  if (!failed && rows.length === 0) return null;

  return (
    <section className="mt-6 pt-4 border-t border-gray-200 dark:border-gray-700" aria-labelledby={`goal-spending-${goalId}`}>
      <h3 id={`goal-spending-${goalId}`} className="text-sm font-semibold text-gray-900 dark:text-white">
        {t('goals:details.spendingTitle')}
      </h3>
      {failed ? (
        <p role="alert" className="mt-1 text-sm text-error-700 dark:text-error-400">{t('goals:details.spendingFailed')}</p>
      ) : (
        <>
          <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">{t('goals:details.spendingHint')}</p>
          <ul className="mt-2 max-h-72 overflow-y-auto divide-y divide-gray-100 dark:divide-gray-700">
            {rows.map((r) => (
              <li key={r.id}>
                <Link href={editHrefFor(r.id, '/goals')}
                  className="flex min-h-11 items-center gap-2 rounded-lg py-2 text-sm text-gray-900 dark:text-white hover:bg-gray-50 dark:hover:bg-gray-700/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500">
                  <span className="tabular-nums">{r.transactionDate}</span>
                  <span className="min-w-0 flex-1 truncate">{r.description}</span>
                  <span className="font-semibold tabular-nums">{isValueVisible ? formatCashAmount(Number(r.amount), r.currency) : '•••••'}</span>
                  <span aria-hidden="true" className="text-gray-400">›</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
