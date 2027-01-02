'use client';

import { useQuery } from '@tanstack/react-query';
import { useAppMode } from './useAppMode';
import { QUERY_KEYS } from './useDataSynchronization';
import { loanService } from '@/services/loanService';

/** What borrowing to invest has made so far, for each of these loans. Not in demo mode: no backend. */
export function useLoanInvestmentResults(loanIds: string[]) {
    const { isDemo, isAuthenticated, user } = useAppMode();
    return useQuery({
        queryKey: [QUERY_KEYS.LOAN_INVESTMENT_RESULTS, loanIds, user?.id ?? 'anonymous'],
        queryFn: async () => (await loanService.getInvestmentResults(loanIds)).data ?? [],
        enabled: isAuthenticated && !isDemo && loanIds.length > 0,
    });
}
