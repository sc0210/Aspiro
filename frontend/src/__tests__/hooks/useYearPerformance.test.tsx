import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useYearPerformance } from '@/hooks/useYearPerformance';
import { portfolioService } from '@/services/portfolioService';

const mockTwr = jest.fn();
jest.mock('@/hooks/usePortfolioTwr', () => ({ usePortfolioTwr: () => mockTwr() }));
jest.mock('@/services/portfolioService', () => ({ portfolioService: { getBenchmarkData: jest.fn() } }));
const getBenchmarkData = portfolioService.getBenchmarkData as jest.Mock;

const read = () => renderHook(() => useYearPerformance(2026), {
    wrapper: ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>,
}).result;

const invested = (to: string) => ({ isLoading: false, data: {
    dailyReturns: [{ date: '2025-06-01', return: 9 }, { date: '2026-01-01', return: 0 }, { date: to, return: 0.2 }],
    dailyValues: [{ date: '2026-01-01', value: 100, cash_flow: 0 }, { date: to, value: 150, cash_flow: 30 }],
} });
const closes = (...points: [string, number][]) => ({ points: points.map(([date, close]) => ({ date, close, returnPct: 0 })) });

it('measures the benchmarks in TWD over the same days as the portfolio', async () => {
    mockTwr.mockReturnValue(invested('2026-12-31'));
    getBenchmarkData.mockImplementation((symbol: string) => Promise.resolve({
        '0050.TW': closes(['2025-12-30', 100], ['2026-06-01', 90], ['2026-12-31', 125], ['2027-01-04', 999]),
        SPY: closes(['2025-12-31', 100], ['2026-12-31', 110]),
        'TWD=X': closes(['2025-12-31', 30], ['2026-12-31', 27]),
    }[symbol]));
    const result = read();
    await waitFor(() => expect(result.current.benchmarks).toHaveLength(2));
    expect(result.current.benchmarks[0]).toEqual({ symbol: '0050', percent: 25 });
    expect(result.current.benchmarks[1].percent).toBeCloseTo(-1, 6); // up 10% in dollars worth 10% less
    expect(result.current.own?.percent).toBeCloseTo(20, 6);
    expect(result.current.market).toBe(20);
});

it('stops where the portfolio did, and drops a benchmark that began later or would not load', async () => {
    mockTwr.mockReturnValue(invested('2026-03-31'));
    getBenchmarkData.mockImplementation((symbol: string) => symbol === '0050.TW'
        ? Promise.resolve(closes(['2025-12-31', 100], ['2026-03-31', 105], ['2026-12-31', 200]))
        : symbol === 'SPY' ? Promise.resolve(closes(['2026-07-01', 1], ['2026-12-31', 2])) : Promise.reject(new Error('down')));
    const result = read();
    await waitFor(() => expect(result.current.benchmarks).toEqual([{ symbol: '0050', percent: expect.closeTo(5, 6) }]));
});

it('asks for no benchmark when nothing was invested', () => {
    getBenchmarkData.mockClear();
    mockTwr.mockReturnValue({ isLoading: false, data: null });
    expect(read().current).toMatchObject({ own: null, market: null, benchmarks: [] });
    expect(getBenchmarkData).not.toHaveBeenCalled();
});
