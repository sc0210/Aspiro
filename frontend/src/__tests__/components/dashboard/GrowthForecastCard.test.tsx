/** The forecast must not read better than the pages it summarises. */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { GrowthForecastCard } from '@/components/dashboard/GrowthForecastCard';

const mockTrends = jest.fn();
jest.mock('@/hooks/useYearOfMonths', () => ({ useYearOfMonths: () => ({ data: mockTrends() }) }));
jest.mock('@/hooks/useWalletTrends', () => ({ useWalletTrends: () => ({ data: [] }) }));
jest.mock('@/hooks/useGoals', () => ({
  useGoals: () => ({ data: [
    { id: 'undated', title: 'Someday', category: 'savings', status: 'active', priority: 'low', currency: 'TWD', targetAmount: 50_000, currentAmount: 0 },
    { id: 'full', title: 'Funded', category: 'savings', status: 'active', priority: 'low', currency: 'TWD', targetAmount: 10, currentAmount: 10 },
    { id: 'home', title: 'Home', category: 'house_down_payment', status: 'active', priority: 'high', currency: 'TWD', targetAmount: 900_000, currentAmount: 0, targetDate: '2099-01-01' },
    { id: 'fire', title: 'FIRE', category: 'retirement', status: 'active', priority: 'low', currency: 'TWD', targetAmount: 9_000_000, currentAmount: 0 },
  ] }),
}));
jest.mock('@/hooks/useExpenseBreakdown', () => ({
  useExpenseBreakdown: () => ({
    categories: [{ key: 'food', name: 'Food', icon: '', monthlyAvg: 20_000, isRoutine: true }, { key: 'debtInterest', name: 'Debt interest', icon: '', monthlyAvg: 5_000, isRoutine: true }],
    totalMonthlyExpense: 25_000, avgMonthlyIncome: 30_000, monthlyPrincipal: 0, monthsAveraged: 3, hasData: true, isLoading: false,
  }),
}));
jest.mock('@/contexts/PrivacyContext', () => ({ usePrivacy: () => ({ isValueVisible: true }) }));
jest.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({ i18n: { language: 'en' }, t: (k: string, d?: unknown) => (typeof d === 'object' && d ? `${k} ${JSON.stringify(d)}` : k) }),
}));

const stats = { total_asset: 5_000_000, total_debt: 1_000_000, portfolio_wallet: 3_000_000, emergencyFundMonths: 4.2, monthlyIncome: 0, monthlyExpenses: 0 };
const month = (n: number, saved: number) => ({ month: `2020-${String(n).padStart(2, '0')}`, income: 50_000, expenses: 50_000 - saved });

it('shows the debt owed, the usual runway and a 7% return', () => {
  mockTrends.mockReturnValue([month(1, 0)]);
  render(<GrowthForecastCard stats={stats} />);
  expect(screen.queryByText('growthForecast.debtFree')).not.toBeInTheDocument();
  expect(screen.getByText('growthForecast.stage_debt').closest('div')!.parentElement).toHaveTextContent('100');
  expect(screen.getByText(/^4\.2 /)).toBeInTheDocument();
  expect(screen.getByText('7.0%')).toBeInTheDocument();
});

it('dates the goals by what is really saved, not by net worth', () => {
  // Net worth is far above the goal, yet nothing is being saved toward it.
  mockTrends.mockReturnValue([month(1, -10_000)]);
  render(<GrowthForecastCard stats={stats} />);
  expect(screen.getAllByText(/plan\.status\.stalled/)).toHaveLength(2);
  // A goal without a date has none to miss, and a funded one needs no chip.
  expect(screen.getByText('growthForecast.goalsBehind {"behind":1,"total":3}')).toBeInTheDocument();
  expect(screen.queryByText('Funded')).not.toBeInTheDocument();
  expect(screen.queryByText('FIRE')).not.toBeInTheDocument();
});
