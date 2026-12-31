'use client';

import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { usePortfolioTwr } from './usePortfolioTwr';
import { benchmarkDaysFrom, rebaseBenchmark, shiftDays } from '@/lib/portfolio/trendRange';
import { marketGain, yearReturn } from '@/lib/review';
import { portfolioService } from '@/services/portfolioService';

/** The rate is asked for as a benchmark too: the portfolio's return is in TWD, so SPY's has to be. */
const SYMBOLS = ['0050.TW', 'SPY', 'TWD=X'];

/** The portfolio's year against 0050 and SPY, in TWD over the same days, and what the market added. */
export function useYearPerformance(year: number) {
    const twr = usePortfolioTwr();
    const own = useMemo(() => yearReturn(twr.data?.dailyReturns ?? [], year), [twr.data, year]);
    const market = useMemo(() => marketGain(twr.data?.dailyValues ?? [], year), [twr.data, year]);
    // The first return is measured from the close before it.
    const start = own ? shiftDays(own.from, 1) : '';
    const days = own ? benchmarkDaysFrom(start) : 0;
    const [tw50, spy, usd] = useQueries({
        queries: SYMBOLS.map((symbol) => ({
            queryKey: ['benchmark', symbol, days],
            queryFn: () => portfolioService.getBenchmarkData(symbol, days),
            enabled: !!own,
            staleTime: 60 * 60 * 1000,
            retry: false,
        })),
    }).map(({ data }) => {
        const points = data?.points ?? [];
        // History that begins after the start (the API goes back five years) would compare part of the year with all of it.
        if (!own || !points.some((p) => p.date <= start)) return null;
        const last = rebaseBenchmark(points, start, own.to).at(-1);
        return last ? last.returnPct : null;
    });
    const benchmarks = [
        ...(tw50 === null ? [] : [{ symbol: '0050', percent: tw50 }]),
        ...(spy === null || usd === null ? [] : [{ symbol: 'SPY', percent: ((1 + spy / 100) * (1 + usd / 100) - 1) * 100 }]),
    ];
    return { own, market, benchmarks, isLoading: twr.isLoading };
}
