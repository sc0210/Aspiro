/** /review: the CSV export of the month on screen (not in demo mode), and a month opened from the year. */
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ReviewPage from '@/app/review/page';
import { monthRange } from '@/lib/review';

const mockMode = { isAuthenticated: true, isDemo: false, isLoading: false };
const mockEmpty = { value: false };
const mockDownload = jest.fn().mockResolvedValue(undefined);
const range = monthRange('2026-09', new Date(2026, 9, 20));

jest.mock('@/hooks/useAppMode', () => ({ useAppMode: () => mockMode }));
jest.mock('@/hooks/useMediaQuery', () => ({ useIsMobile: () => false }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ replace: jest.fn() }), usePathname: () => '/review' }));
jest.mock('@/services/transactionService', () => ({ transactionService: { downloadCSV: (...a: unknown[]) => mockDownload(...a) } }));
jest.mock('@/hooks/useReviewTopTransactions', () => ({ useReviewTopTransactions: jest.fn() }));
const mockMonth = jest.fn();
jest.mock('@/components/review/YearReview', () => ({
  YearReview: ({ viewSwitch, initialYear, onOpenMonth }: { viewSwitch: React.ReactNode; initialYear?: number; onOpenMonth: (m: string) => void }) => (
    <div>{viewSwitch}<p>year {initialYear ?? 'default'}</p><button onClick={() => onOpenMonth('2025-03')}>open</button></div>
  ),
}));
jest.mock('@/hooks/useMonthReview', () => ({
  useMonthReview: (month: string) => mockMonth(month) ?? ({
    review: { range, isEmpty: mockEmpty.value }, context: {}, isLoading: false, isError: false,
  }),
}));
jest.mock('@/components/layout/DashboardLayout', () => ({
  DashboardLayout: ({ children, topBarActions }: { children: React.ReactNode; topBarActions?: React.ReactNode }) => (
    <div><div data-testid="topbar">{topBarActions}</div>{children}</div>
  ),
}));
jest.mock('@/components/review/MonthPicker', () => ({ MonthPicker: ({ onChange }: { onChange: (m: string) => void }) => <button onClick={() => onChange('2024-12')}>step</button> }));
jest.mock('@/components/review/ReviewHero', () => ({ ReviewHero: () => null }));
jest.mock('@/components/review/MonthContextCard', () => ({ MonthContextCard: () => null }));
jest.mock('@/components/review/NextMonthCard', () => ({ NextMonthCard: () => null }));
jest.mock('@/components/review/SpendingBreakdown', () => ({ SpendingBreakdown: () => null, IncomeBreakdown: () => null }));
jest.mock('@/components/review/WealthMoveCard', () => ({ WealthMoveCard: () => null }));
jest.mock('@/components/review/TopTransactionsCard', () => ({ TopTransactionsCard: () => null }));
jest.mock('@/components/review/GoalsTodayCard', () => ({ GoalsTodayCard: () => null }));
jest.mock('react-hot-toast', () => ({ __esModule: true, default: { error: jest.fn() } }));
jest.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({ t: (_k: string, f?: string) => (typeof f === 'string' ? f : _k) }),
}));

beforeEach(() => { mockMode.isDemo = false; mockMode.isAuthenticated = true; mockEmpty.value = false; mockDownload.mockClear(); });

it('exports exactly the month on screen', async () => {
  render(<ReviewPage />);
  fireEvent.click(screen.getByRole('button', { name: /Export month/ }));
  await waitFor(() => expect(mockDownload).toHaveBeenCalledWith(range.from, range.to));
  expect(range.from).toBe('2026-09-01');
  expect(range.to).toBe('2026-09-30');
});

it('has no export in demo mode', () => {
  mockMode.isDemo = true;
  mockMode.isAuthenticated = false;
  render(<ReviewPage />);
  expect(screen.queryByRole('button', { name: /Export month/ })).not.toBeInTheDocument();
});


it('is disabled for a month with nothing recorded', () => {
  mockEmpty.value = true;
  render(<ReviewPage />);
  expect(screen.getByRole('button', { name: /Export month/ })).toBeDisabled();
});

it('opens the month picked in the year view, and goes back to that year', () => {
  render(<ReviewPage />);
  fireEvent.click(screen.getByRole('button', { name: 'review.view.year' }));
  expect(screen.getByText('year default')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'open' }));
  expect(mockMonth).toHaveBeenLastCalledWith('2025-03');
  fireEvent.click(screen.getByRole('button', { name: 'review.view.year' }));
  expect(screen.getByText('year 2025')).toBeInTheDocument();
  // Stepping on from there moves the year with it.
  fireEvent.click(screen.getByRole('button', { name: 'review.view.month' }));
  fireEvent.click(screen.getByRole('button', { name: 'step' }));
  fireEvent.click(screen.getByRole('button', { name: 'review.view.year' }));
  expect(screen.getByText('year 2024')).toBeInTheDocument();
});
