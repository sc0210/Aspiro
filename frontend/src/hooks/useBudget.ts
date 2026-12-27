'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { demoBudget } from '@/data/demoBudget';
import { budgetService, type BudgetOverview, type BudgetWrite } from '@/services/budgetService';
import { useDualModeQuery } from './useAuthenticatedQuery';
import { QUERY_KEYS } from './useDataSynchronization';

export function useBudget() {
  return useDualModeQuery<BudgetOverview>([QUERY_KEYS.BUDGET], () => budgetService.overview(), () => demoBudget, { refetchOnMount: true });
}

export function useBudgetActions() {
  const queryClient = useQueryClient();
  const onSuccess = () => queryClient.invalidateQueries({ queryKey: [QUERY_KEYS.BUDGET] });
  return {
    save: useMutation({ mutationFn: (v: { body: BudgetWrite; id?: string }) => budgetService.save(v.body, v.id), onSuccess }),
    remove: useMutation({ mutationFn: (id: string) => budgetService.remove(id), onSuccess }),
  };
}
