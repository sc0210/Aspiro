'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppMode } from './useAppMode';
import { reportsService, type MonthlyTrend } from '@/services/reportsService';
import { demoReviewTrends } from '@/data/demoReview';
import { dayStringOf, monthKeyOf, monthRange, shiftMonth } from '@/lib/review';

/**
 * Twelve months of income and spending totals, ending today: the month review
 * places a month among them, the goal plan reads the user's saving pace off
 * them. One key, so whichever page opens first fetches for both.
 *
 * The window is anchored to today (keyed on the day, so a tab left open
 * across midnight moves with it), never to a month being viewed.
 */
export function useYearOfMonths() {
    const { isDemo, isAuthenticated, user } = useAppMode();
    const identity = isDemo ? 'demo' : user?.id ?? 'anonymous';
    const todayKey = dayStringOf(new Date());
    const window = useMemo(() => {
        const today = new Date();
        return { from: monthRange(shiftMonth(monthKeyOf(today), -11)).from, to: dayStringOf(today) };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- todayKey is the trigger
    }, [todayKey]);

    return useQuery({
        queryKey: ['review-context', identity, window.to],
        // React Query fails a query that resolves undefined, so an empty body is null.
        queryFn: (): Promise<MonthlyTrend[] | null> =>
            isDemo
                ? Promise.resolve(demoReviewTrends.monthlyTrends)
                : reportsService.getMonthlyTrends({ dateFrom: window.from, dateTo: window.to }).then((r) => r.data ?? null),
        enabled: isDemo || isAuthenticated,
        staleTime: 5 * 60 * 1000,
        retry: false,
    });
}
