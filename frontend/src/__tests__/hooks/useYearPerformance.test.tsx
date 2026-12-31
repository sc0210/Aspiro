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

it('measures the benchmarks over the same days as the portfolio', async () => {
    mockTwr.mockReturnValue({ isLoading: false, data: {
        dailyReturns: [{ date: '2025-06-01', return: 9 }, { date: '2026-01-01', return: 0 }, { date: '2026-12-31', return: 0.2 }],
        dailyValues: [{ date: '2026-01-01', value: 100, cash_flow: 0 }, { date: '2026-12-31', value: 150, cash_flow: 30 }],
    } });
    getBenchmarkData.mockImplementation((symbol: string) => symbol === 'SPY' ? Promise.reject(new Error('down')) : Promise.resolve({ points: [
        { date: '2025-12-30', close: 100, returnPct: 0 }, { date: '2026-06-01', close: 90, returnPct: 0 },
        { date: '2026-12-31', close: 125, returnPct: 0 }, { date: '2027-01-04', close: 999, returnPct: 0 },
    ] }));
    const result = read();
    await waitFor(() => expect(result.current.benchmarks).toHaveLength(1));
    expect(result.current.benchmarks[0]).toEqual({ symbol: '0050.TW', percent: 25 });
    expect(result.current.own?.percent).toBeCloseTo(20, 6);
    expect(result.current.market).toBe(20);
});

it('asks for no benchmark when nothing was invested', () => {
    getBenchmarkData.mockClear();
    mockTwr.mockReturnValue({ isLoading: false, data: null });
    expect(read().current).toMatchObject({ own: null, market: null, benchmarks: [] });
    expect(getBenchmarkData).not.toHaveBeenCalled();
});
