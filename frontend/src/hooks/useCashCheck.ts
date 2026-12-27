'use client';

import { useDemo } from '@/contexts/DemoContext';
import { transactionService, type CashCheck } from '@/services/transactionService';
import { useDualModeQuery } from './useAuthenticatedQuery';
import { QUERY_KEYS } from './useDataSynchronization';

/** The cash on the books and, given a gap, the entries that may explain it. */
export function useCashCheck(gap?: number, since?: string, enabled = true) {
  const { getDemoStats } = useDemo();
  return useDualModeQuery<CashCheck>(
    [QUERY_KEYS.CASH_CHECK, gap ?? null, since ?? null],
    () => transactionService.getCashCheck(gap, since),
    () => {
      const stats = getDemoStats();
      return {
        life: Number(stats.life_wallet) || 0, emergency: Number(stats.emergency_wallet) || 0, held: 0,
        repeated: [], unpaid_buys: [], exact: [],
      };
    },
    // An entry fixed from a lead comes straight back here: never answer from before the fix.
    { enabled, refetchOnMount: 'always' },
  );
}
