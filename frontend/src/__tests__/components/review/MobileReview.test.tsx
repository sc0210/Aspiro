/**
 * The month on a phone: one side of it at a time.
 *
 * Spending (where it went, its biggest expenses) or income (where it came from,
 * its biggest income) behind a two-way switch, then the year around it. The
 * phone used to show the spending side only; income stayed on the desktop.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MobileReview } from '@/components/review/MobileReview';
import { useReviewTopTransactions } from '@/hooks/useReviewTopTransactions';
import { buildMonthReview, monthRange } from '@/lib/review';

const review = buildMonthReview(
    monthRange('2026-09', new Date(2026, 9, 20)),
    { totalIncome: 70_000, totalExpenses: 30_000 },
    undefined,
);

jest.mock('@/hooks/useReviewTopTransactions', () => ({ useReviewTopTransactions: jest.fn() }));
let mockLoading = false;
jest.mock('@/hooks/useMonthReview', () => ({
    useMonthReview: () => ({ review, context: undefined, contextLoading: false, contextError: false, isLoading: mockLoading, isError: false }),
}));
jest.mock('@/hooks/useAppMode', () => ({ useAppMode: () => ({ isAuthenticated: false, isDemo: true, isLoading: false }) }));
jest.mock('@/components/layout/DashboardLayout', () => ({
    DashboardLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
jest.mock('@/components/layout/PageHeader', () => ({ PageHeader: () => null }));
jest.mock('@/components/dashboard/BiggerScreenHint', () => ({ BiggerScreenHint: () => null }));
jest.mock('@/components/review/MonthPicker', () => ({ MonthPicker: () => null }));
jest.mock('@/components/review/ReviewHero', () => ({ ReviewHero: () => <p>hero</p> }));
jest.mock('@/components/review/NextMonthCard', () => ({ NextMonthCard: () => null }));
jest.mock('@/components/review/MonthContextCard', () => ({ MonthContextCard: () => <p>the year around it</p> }));
jest.mock('@/components/review/SpendingBreakdown', () => ({
    SpendingBreakdown: () => <p>where it went</p>,
    IncomeBreakdown: () => <p>where it came from</p>,
}));
jest.mock('@/components/review/TopTransactionsCard', () => ({
    TopTransactionsCard: ({ kind }: { kind: string }) => <p>{`biggest ${kind}`}</p>,
}));
jest.mock('react-i18next', () => ({
    initReactI18next: { type: '3rdParty', init: () => {} },
    useTranslation: () => ({ t: (k: string, d?: unknown) => (typeof d === 'string' ? d : k), i18n: { language: 'en' } }),
}));

it('shows the spending side first, and the income side on the switch', () => {
    render(<MobileReview monthKey="2026-09" setMonthKey={jest.fn()} />);

    expect(screen.getByRole('button', { name: 'Spending', pressed: true })).toBeInTheDocument();
    expect(screen.getByText('where it went')).toBeInTheDocument();
    expect(screen.getByText('biggest expense')).toBeInTheDocument();
    expect(screen.queryByText('where it came from')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Income' }));

    expect(screen.getByText('where it came from')).toBeInTheDocument();
    expect(screen.getByText('biggest income')).toBeInTheDocument();
    expect(screen.queryByText('where it went')).not.toBeInTheDocument();
    expect(screen.getByText('the year around it')).toBeInTheDocument();
});

it('asks for the biggest rows while the month is still loading', () => {
    mockLoading = true;
    render(<MobileReview monthKey="2026-09" setMonthKey={jest.fn()} />);

    expect(screen.queryByText('biggest expense')).not.toBeInTheDocument();
    expect(useReviewTopTransactions).toHaveBeenCalledWith(review.range);
});
