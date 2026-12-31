'use client';

import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { usePortfolioTwr } from './usePortfolioTwr';
import { benchmarkDaysFrom, rebaseBenchmark, shiftDays } from '@/lib/portfolio/trendRange';
import { marketGain, yearReturn } from '@/lib/review';
import { portfolioService } from '@/services/portfolioService';

const BENCHMARKS = ['0050.TW', 'SPY'];

/** The portfolio's year against two benchmarks over the same days, and what the market added in TWD. */
export function useYearPerformance(year: number) {
    const twr = usePortfolioTwr();
    const own = useMemo(() => yearReturn(twr.data?.dailyReturns ?? [], year), [twr.data, year]);
    const market = useMemo(() => marketGain(twr.data?.dailyValues ?? [], year), [twr.data, year]);
    // The first return is measured from the close before it.
    const start = own ? shiftDays(own.from, 1) : `${year - 1}-12-31`;
    const days = benchmarkDaysFrom(start);
    const benchmarks = useQueries({
        queries: BENCHMARKS.map((symbol) => ({
            queryKey: ['benchmark', symbol, days],
            queryFn: () => portfolioService.getBenchmarkData(symbol, days),
            enabled: !!own,
            staleTime: 60 * 60 * 1000,
            retry: false,
        })),
    }).flatMap(({ data }, i) => {
        const last = rebaseBenchmark(data?.points ?? [], start, `${year}-12-31`).at(-1);
        return last ? [{ symbol: BENCHMARKS[i], percent: last.returnPct }] : [];
    });
    return { own, market, benchmarks, isLoading: twr.isLoading };
}
