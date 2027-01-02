/** One large payment on a chosen day: the result per loan, and what it does to payments and cash. */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { LumpSumCard } from '@/components/loans/LumpSumCard';
import type { DebtAccount } from '@/services/loanService';

const mockVisible = { value: true };
jest.mock('@/contexts/PrivacyContext', () => ({ usePrivacy: () => ({ isValueVisible: mockVisible.value }) }));
// The API sends decimals as strings.
jest.mock('@/hooks/useOptimizedDashboard', () => ({
  useOptimizedDashboard: () => ({ data: { data: { stats: { life_wallet: '30000', emergency_wallet: '10000' } } } }),
}));
jest.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({ t: (k: string, o?: Record<string, unknown>) => (o ? `${k} ${Object.values(o).join(' ')}` : k) }),
}));

const loan = (id: string, over: Partial<Record<keyof DebtAccount, string>>) => ({
  id, name: `Loan ${id}`, lender_name: null, currency: 'TWD', status: 'active', interest_rate: '0', payment_due_day: 10,
  next_payment_date: '2027-01-10', ...over,
}) as unknown as DebtAccount;

beforeEach(() => {
  mockVisible.value = true;
  jest.useFakeTimers({ now: new Date('2027-01-05T04:00:00Z') });
});
afterEach(() => jest.useRealTimers());

const loans = [
  loan('a', { current_balance: '24000', minimum_payment: '1000' }),
  loan('b', { current_balance: '50000', minimum_payment: '2000' }),
];

it('works out each loan, then the payments and cash together', () => {
  render(<LumpSumCard loans={loans} />);
  expect(screen.queryByText('lumpSum.total')).not.toBeInTheDocument();
  const [a, b] = screen.getAllByRole('group').map((g) => within(g));

  // Cleared in full after four payments, and it follows the day when that moves.
  fireEvent.click(a.getByRole('button', { name: 'lumpSum.all' }));
  fireEvent.change(a.getByLabelText('lumpSum.day'), { target: { value: '2027-04-10' } });
  expect(a.getByRole('textbox')).toHaveValue('20,000');
  expect(screen.getByText(/lumpSum.cleared NT\$1,000/)).toBeInTheDocument();

  // Half of the other one, before any payment.
  fireEvent.change(b.getByLabelText('lumpSum.day'), { target: { value: '2027-01-09' } });
  fireEvent.change(b.getByRole('textbox'), { target: { value: '25000' } });
  expect(screen.getByText(/lumpSum.lower NT\$2,000 NT\$1,000/)).toBeInTheDocument();
  expect(screen.getByText(/lumpSum.shorter 12/)).toBeInTheDocument();

  expect(screen.getByText('NT$3,000 → NT$1,000')).toBeInTheDocument();
  expect(screen.getByText('NT$40,000 → −NT$5,000')).toBeInTheDocument();
  expect(screen.getByText('lumpSum.short')).toBeInTheDocument();
});

it('leaves alone a loan nothing extra is paid on, and an instalment already recorded', () => {
  render(<LumpSumCard loans={[
    loan('a', { current_balance: '800', minimum_payment: '1000' }), // ends by itself on the next due day
    loan('b', { current_balance: '50000', minimum_payment: '2000', last_payment_date: '2027-01-04' }),
  ]} />);
  const b = within(screen.getAllByRole('group')[1]);
  expect(b.getByText(/lumpSum.owed NT\$50,000/)).toBeInTheDocument();
  fireEvent.change(b.getByRole('textbox'), { target: { value: '25000' } });
  expect(screen.getByText('NT$3,000 → NT$2,000')).toBeInTheDocument();
});

it('asks for a day when it has passed, and works nothing out', () => {
  render(<LumpSumCard loans={loans} />);
  const a = within(screen.getAllByRole('group')[0]);
  fireEvent.change(a.getByLabelText('lumpSum.day'), { target: { value: '2026-12-01' } });
  fireEvent.change(a.getByRole('textbox'), { target: { value: '5000' } });
  expect(screen.getByRole('alert')).toHaveTextContent('lumpSum.pickDay');
  expect(screen.queryByText('lumpSum.total')).not.toBeInTheDocument();
});

it('keeps the amount owed hidden when values are', () => {
  mockVisible.value = false;
  render(<LumpSumCard loans={loans} />);
  const a = within(screen.getAllByRole('group')[0]);
  fireEvent.click(a.getByRole('button', { name: 'lumpSum.all' }));
  expect(a.getByRole('textbox')).toHaveValue('');
});

it('a loan its minimum never clears can still be paid off', () => {
  render(<LumpSumCard loans={[loan('a', { current_balance: '100000', interest_rate: '12', minimum_payment: '1000' })]} />);
  fireEvent.click(screen.getByRole('button', { name: 'lumpSum.all' }));
  expect(screen.getByText('lumpSum.never')).toBeInTheDocument();
  expect(screen.getByText('NT$100,000')).toBeInTheDocument();
});
