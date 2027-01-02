import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import en from '@/locales/en/common.json';
import transactions from '@/locales/en/transactions.json';
import { YearReview } from '@/components/review/YearReview';
import type { YearReport } from '@/services/reportsService';

const mockYear = jest.fn();
jest.mock('@/hooks/useYearReview', () => ({ useYearReview: (year: number) => mockYear(year) }));
const mockReplace = jest.fn();
const mockMode = { isAuthenticated: true, isDemo: false, isLoading: false };
jest.mock('@/hooks/useAppMode', () => ({ useAppMode: () => mockMode }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ replace: mockReplace }) }));
const mockPerformance = jest.fn();
jest.mock('@/hooks/useYearPerformance', () => ({ useYearPerformance: () => mockPerformance() }));
jest.mock('@/hooks/useAccessTier', () => ({ useAccessTier: () => ({ isPremium: true }) }));
jest.mock('@/contexts/PrivacyContext', () => ({ usePrivacy: () => ({ isValueVisible: true, maskValue: (v: string) => v }) }));
jest.mock('@/components/layout/DashboardLayout', () => ({ DashboardLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
jest.mock('@/components/layout/PageHeader', () => ({ PageHeader: () => null }));

const i18n = i18next.createInstance();
i18n.init({
    lng: 'en', ns: ['common', 'transactions'], defaultNS: 'common', resources: { en: { common: en, transactions } },
    interpolation: { escapeValue: false }, react: { useSuspense: false },
});

const YEAR = 2026;
const report: YearReport = {
    year: YEAR, elapsed: 12, finished: 12, firstMonth: 1, firstYear: 2025,
    spending: { 'group:food': [...Array(11).fill(1_000), 13_000], 'group:housing': Array(12).fill(2_000) },
    income: { Salary: Array(12).fill(5_000), Gift: [...Array(11).fill(0), 700_000] },
    invested: [0, 26_000, ...Array(10).fill(0)],
    large: [{ date: '2026-12-05', description: 'Oven', category: 'Shopping', amount: 12_000 }],
    openingIncome: {}, openingSpending: 0, principal: Array(12).fill(500), loanPayments: Array(12).fill(600), entries: 1_234, days: 300,
};
const show = (over: Record<string, unknown> = {}, isMobile = false, props: Partial<React.ComponentProps<typeof YearReview>> = {}) => {
    mockYear.mockReturnValue({ report, previous: null, isLoading: false, isError: false, moves: {}, balances: { isLoading: false, isError: false }, ...over });
    return render(<I18nextProvider i18n={i18n}><YearReview viewSwitch={null} isMobile={isMobile} {...props} /></I18nextProvider>);
};

beforeEach(() => {
    jest.useFakeTimers({ now: new Date(YEAR, 11, 31, 12) });
    mockPerformance.mockReturnValue({ own: null, market: null, benchmarks: [], isLoading: false });
});
afterEach(() => jest.useRealTimers());

it('totals the year and keeps a gift apart from what was earned', () => {
    show();
    expect(screen.getByRole('button', { name: /^Spent/ })).toHaveTextContent('NT$48,000');
    expect(screen.getByRole('button', { name: /^Earned/ })).toHaveTextContent('NT$60,000');
    const kept = screen.getByRole('button', { name: /^Kept/ });
    expect(kept).toHaveTextContent('NT$12,000');
    fireEvent.click(kept);
    expect(screen.getByText(/^20% of what you earned/)).toHaveTextContent('NT$700,000 of other income');
});

it('says what a month costs without the large expenses', () => {
    show();
    expect(screen.getByText('Oven')).toBeInTheDocument();
    expect(screen.getByText(/Without them, a month averages NT\$3,000/)).toBeInTheDocument();
});

it('lists every month by group on a computer, not on a phone', () => {
    const { unmount } = show();
    const food = within(screen.getByRole('table')).getByRole('row', { name: /Food/ });
    expect(within(food).getAllByRole('cell')).toHaveLength(14);
    expect(food).toHaveTextContent('24,000');
    expect(food).not.toHaveTextContent('NT$'); // the unit is in the caption
    unmount();
    show({}, true);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
});

it('compares with last year only when it was recorded whole', () => {
    const previous = { ...report, year: 2025, spending: { 'group:food': Array(12).fill(3_000) } };
    const { unmount } = show({ previous });
    expect(screen.getByText(/NT\$12,000 more than last year/)).toBeInTheDocument();
    unmount();
    show({ previous: { ...previous, firstMonth: 10 } });
    expect(screen.queryByText(/than last year/)).not.toBeInTheDocument();
});

it('stops at the first year on record and at this one', () => {
    show();
    expect(screen.getByRole('button', { name: 'Next year' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Previous year' }));
    expect(mockYear).toHaveBeenLastCalledWith(2025);
    expect(screen.getByRole('button', { name: 'Previous year' })).toBeDisabled();
});

it('says so when the year is empty or would not load', () => {
    const { unmount } = show({ report: { ...report, spending: {}, income: {} } });
    expect(screen.getByText('Nothing recorded this year')).toBeInTheDocument();
    unmount();
    show({ report: undefined, isError: true });
    expect(screen.getByText("This year wouldn't load")).toBeInTheDocument();
});

it('sends a signed-out reader to sign in instead of calling the year empty', () => {
    mockMode.isAuthenticated = false;
    show({ report: undefined });
    mockMode.isAuthenticated = true;
    expect(mockReplace).toHaveBeenCalledWith('/auth/signin');
    expect(screen.queryByText('Nothing recorded this year')).not.toBeInTheDocument();
});

it('says what the change in net worth is made of, and what the market did', () => {
    mockPerformance.mockReturnValue({ own: { percent: 31.4 }, market: 50_000, benchmarks: [{ symbol: 'SPY', percent: 8 }], isLoading: false });
    show({ moves: { netWorth: { open: 100_000, close: 870_000, change: 770_000 } } });
    const bridge = screen.getByText('Why net worth changed').closest('div')!.parentElement!;
    expect(within(bridge).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
        'Kept from earnings+NT$12,000', 'Other income (family, gifts)+NT$700,000',
        'Market gains and losses+NT$50,000', 'Held for others, sales and the rest+NT$8,000',
    ]);
    expect(screen.getByText('+31.4%')).toBeInTheDocument();
    expect(screen.getByText('+8.0%')).toBeInTheDocument();
});

it('does not explain a year the ledger began partway through', () => {
    show({ report: { ...report, firstYear: YEAR, firstMonth: 9 }, moves: { netWorth: { open: 1, close: 2, change: 1 } } });
    expect(screen.queryByText('Why net worth changed')).not.toBeInTheDocument();
});

it('waits for the market figure before splitting net worth', () => {
    mockPerformance.mockReturnValue({ own: null, market: null, benchmarks: [], isLoading: true });
    show({ moves: { netWorth: { open: 1, close: 2, change: 1 } } });
    expect(screen.queryByText('Why net worth changed')).not.toBeInTheDocument();
});

it('reads earnings and savings under the monthly totals, and names what to work on', () => {
    show();
    expect(within(screen.getByRole('table')).getByRole('row', { name: /^Kept from earnings/ })).toHaveTextContent('12,000');
    expect(screen.getByText(/You kept 20% of what you earned/)).toBeInTheDocument();
    expect(screen.getByText(/1,234 entries on 300 days/)).toBeInTheDocument();
});

it('shows what was invested each month under the totals, and only when something was', () => {
    const { unmount } = show();
    const row = within(screen.getByRole('table')).getByRole('row', { name: /^Investments bought/ });
    expect(within(row).getAllByRole('cell')[1]).toHaveTextContent('26,000');
    unmount();
    show({ report: { ...report, invested: Array(12).fill(0) } });
    expect(screen.queryByText('Investments bought')).not.toBeInTheDocument();
});

it('shows repaid principal under what was kept, and only interest in the spending', () => {
    show({ report: { ...report, spending: { ...report.spending, 'group:loan': Array(12).fill(100) } } });
    const table = within(screen.getByRole('table'));
    expect(table.getByRole('row', { name: /Interest and fees/ })).toHaveTextContent('1,200');
    expect(table.getByRole('row', { name: /^Loan repaid/ })).toHaveTextContent('6,000');
});

it('keeps the loan group\'s own name when no payment is linked to a loan', () => {
    show({ report: { ...report, principal: Array(12).fill(0), spending: { 'group:loan': Array(12).fill(100) } } });
    expect(within(screen.getByRole('table')).queryByRole('row', { name: /Interest and fees/ })).not.toBeInTheDocument();
});

it('opens a month from the table, in the year on screen', () => {
    const onOpenMonth = jest.fn();
    show({ report: { ...report, year: 2025 } }, false, { initialYear: 2025, onOpenMonth });
    expect(mockYear).toHaveBeenLastCalledWith(2025);
    fireEvent.click(within(screen.getByRole('table')).getByRole('button', { name: 'Mar' }));
    expect(onOpenMonth).toHaveBeenCalledWith('2025-03');
});
