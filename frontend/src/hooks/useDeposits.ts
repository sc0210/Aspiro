'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { transactionService, type Deposit } from '@/services/transactionService';
import { useDualModeQuery } from './useAuthenticatedQuery';
import { invalidateDashboardData, QUERY_KEYS } from './useDataSynchronization';

/** Open fixed deposits, the first to mature first. The demo has none. */
export function useDeposits() {
  return useDualModeQuery<Deposit[]>([QUERY_KEYS.DEPOSITS], () => transactionService.getDeposits(), () => []);
}

/** Bring one back to Life with its interest, or give it its next maturity day. */
export function useSettleDeposit() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...how }: { id: string } & ({ back: string; interest: number } | { renewTo: string })) =>
      'renewTo' in how
        ? transactionService.renewDeposit(id, how.renewTo)
        : transactionService.returnDeposit(id, how.back, how.interest),
    // Refused means it changed elsewhere (settled on another device): read it again too.
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: [QUERY_KEYS.TRANSACTIONS] });
      invalidateDashboardData(queryClient);
    },
  });
}
