'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppMode } from './useAppMode';
import { QUERY_KEYS } from './useDataSynchronization';
import { demoYearReport } from '@/data/demoReview';
import { dashboardService } from '@/services/dashboardService';
import { reportsService, type YearReport } from '@/services/reportsService';
import { READ, dayStringOf, wealthMoves } from '@/lib/review';

const STALE_TIME = 5 * 60 * 1000;

/** One year's report, the one before it, and what the balances did over the year. */
export function useYearReview(year: number) {
    const { isDemo, isAuthenticated, user } = useAppMode();
    const enabled = isDemo || isAuthenticated;
    const identity = isDemo ? 'demo' : user?.id ?? 'anonymous';
    // A year still running grows by the day, so the day is part of its key.
    const today = dayStringOf(new Date());
    const running = year === Number(today.slice(0, 4));

    const options = (of: number) => ({
        queryKey: [QUERY_KEYS.REVIEW_YEAR, identity, of, ...(of === year && running ? [today] : [])],
        // React Query fails a query that resolves undefined, so an empty body is null.
        queryFn: (): Promise<YearReport | null> =>
            isDemo ? Promise.resolve(demoYearReport(of)) : reportsService.getYearReport(of).then((r) => r.data ?? null),
        staleTime: STALE_TIME,
        retry: false,
    });
    const report = useQuery({ ...options(year), enabled });
    const previous = useQuery({ ...options(year - 1), enabled });

    const balances = useQuery({
        queryKey: [QUERY_KEYS.WALLET_TRENDS, `year-${year}`, identity, today],
        queryFn: async () => (await dashboardService.getWalletTrends('ytd', isDemo ? undefined : year)).data?.dataPoints ?? [],
        // The demo's balances exist for the running year only.
        enabled: enabled && (!isDemo || running),
        staleTime: STALE_TIME,
        retry: 1,
    });
    // Opened at the close of 1 January, not the day before: that is where a ledger
    // started on New Year's Day books its opening balance.
    const moves = useMemo(
        () => wealthMoves(balances.data, { key: '', from: `${year}-01-02`, to: `${year}-12-31`, days: 0, partial: false, today: '' }, {
            portfolio: READ.portfolio, life: READ.life, emergency: READ.emergency, netWorth: READ.netWorth,
        }),
        [balances.data, year],
    );

    return { report: report.data, previous: previous.data, isLoading: report.isLoading, isError: report.isError, moves, balances };
}
