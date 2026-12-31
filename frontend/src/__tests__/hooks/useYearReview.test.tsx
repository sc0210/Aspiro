import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useYearReview } from '@/hooks/useYearReview';
import { dashboardService } from '@/services/dashboardService';
import { reportsService } from '@/services/reportsService';

const mockMode = { isDemo: false, isAuthenticated: true, user: { id: 'u1' } };
jest.mock('@/hooks/useAppMode', () => ({ useAppMode: () => mockMode }));
jest.mock('@/services/reportsService', () => ({ reportsService: { getYearReport: jest.fn() } }));
jest.mock('@/services/dashboardService', () => ({ dashboardService: { getWalletTrends: jest.fn() } }));

const getYearReport = reportsService.getYearReport as jest.Mock;
const getWalletTrends = dashboardService.getWalletTrends as jest.Mock;
const point = (date: string, totalAsset: number, debtBalance = 0) => ({ date, totalAsset, debtBalance, lifeWallet: totalAsset });
const LAST_YEAR = new Date().getFullYear() - 1;

const read = (year: number) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return renderHook(() => useYearReview(year), {
        wrapper: ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    }).result;
};

beforeEach(() => {
    Object.assign(mockMode, { isDemo: false, isAuthenticated: true });
    getYearReport.mockReset().mockImplementation((year: number) => Promise.resolve({ data: { year } }));
    getWalletTrends.mockReset().mockResolvedValue({ data: { dataPoints: [] } });
});

it('reads the year, the one before, and the balances from the close of 1 January', async () => {
    getWalletTrends.mockResolvedValue({ data: { dataPoints: [
        point(`${LAST_YEAR}-01-01`, 1_000, 400), point(`${LAST_YEAR}-06-30`, 5_000), point(`${LAST_YEAR}-12-31`, 3_000, 100),
    ] } });
    const result = read(LAST_YEAR);
    await waitFor(() => expect(result.current.moves.netWorth).toBeDefined());

    expect(getWalletTrends).toHaveBeenCalledWith('ytd', LAST_YEAR);
    expect(result.current.moves.netWorth).toMatchObject({ open: 600, close: 2_900, change: 2_300, openedInside: false });
    expect(result.current.report).toEqual({ year: LAST_YEAR });
    expect(result.current.previous).toEqual({ year: LAST_YEAR - 1 });
});

it('takes an empty answer as an empty year and a failure as a failure', async () => {
    getYearReport.mockResolvedValue({});
    const empty = read(LAST_YEAR);
    await waitFor(() => expect(empty.current.isLoading).toBe(false));
    expect(empty.current).toMatchObject({ report: null, isError: false });

    getYearReport.mockRejectedValue(new Error('down'));
    const failed = read(LAST_YEAR);
    await waitFor(() => expect(failed.current.isError).toBe(true));
});

it('shows the demo its own year without asking for a report', async () => {
    Object.assign(mockMode, { isDemo: true, isAuthenticated: false });
    const result = read(LAST_YEAR + 1);
    await waitFor(() => expect(result.current.report?.year).toBe(LAST_YEAR + 1));
    expect(getYearReport).not.toHaveBeenCalled();
    await waitFor(() => expect(getWalletTrends).toHaveBeenCalledWith('ytd', undefined));
});

it('asks for nothing signed out', () => {
    mockMode.isAuthenticated = false;
    read(LAST_YEAR);
    expect(getYearReport).not.toHaveBeenCalled();
    expect(getWalletTrends).not.toHaveBeenCalled();
});
