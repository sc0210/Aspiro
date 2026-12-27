'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { transactionService, type Deposit } from '@/services/transactionService';
import { useDualModeQuery } from './useAuthenticatedQuery';
import { invalidateDashboardData, QUERY_KEYS } from './useDataSynchronization';

/** Open fixed deposits, the first to mature first. The demo has none. */
export function useDeposits() {
  return useDualModeQuery<Deposit[]>([QUERY_KEYS.DEPOSITS], () => transactionService.getDeposits(), () => []);
}

export type Settlement = { back: string; interest: number } | { renewTo: string; interest: number } | { close: true };

/** Bring one back to Life with its interest, give it its next maturity day, or stop following it. */
export function useSettleDeposit() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...how }: { id: string } & Settlement) =>
      'renewTo' in how ? transactionService.renewDeposit(id, how.renewTo, how.interest)
        : 'close' in how ? transactionService.closeDeposit(id)
          : transactionService.returnDeposit(id, how.back, how.interest),
    // Refused means it changed elsewhere (settled on another device): read it again too.
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: [QUERY_KEYS.TRANSACTIONS] });
      invalidateDashboardData(queryClient);
    },
  });
}
