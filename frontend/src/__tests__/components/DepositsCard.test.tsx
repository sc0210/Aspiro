/**
 * Fixed deposits, settled when they mature.
 *
 * Harm when broken: a deposit comes back on the wrong day or without its interest,
 * or a renewal is sent as a return and the money shows in Life while the bank holds it.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { DepositsCard } from '@/components/goals/DepositsCard';
import { daysTo, plusMonths } from '@/lib/deposits/days';

const mutate = jest.fn();
let deposits: unknown[] = [];
jest.mock('@/hooks/useDeposits', () => ({
  useDeposits: () => ({ data: deposits }),
  useSettleDeposit: () => ({ mutate, isPending: false }),
}));
jest.mock('@/hooks/useGoals', () => ({ useGoals: () => ({ data: [{ id: 'g', title: 'House' }] }) }));
jest.mock('@/contexts/PrivacyContext', () => ({ usePrivacy: () => ({ isValueVisible: true }) }));
jest.mock('@/lib/portfolio/businessDate', () => ({ businessToday: () => '2027-01-10' }));

const deposit = (over = {}) => ({
  id: 'd', description: 'Bank A', amount: 1000, currency: 'TWD',
  transactionDate: '2026-01-05', maturesOn: '2027-01-05', goalId: 'g', ...over,
});
beforeEach(() => { mutate.mockClear(); deposits = [deposit()]; });

test('nothing without a deposit', () => {
  deposits = [];
  expect(render(<DepositsCard />).container).toBeEmptyDOMElement();
});

test('one that matured comes back on its own day, with its interest', () => {
  render(<DepositsCard />);
  expect(screen.getByText(/House/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Bank A/ }));
  fireEvent.change(screen.getByLabelText(/Interest/), { target: { value: '12.5' } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Move back to Life' }).at(-1)!);
  expect(mutate.mock.calls[0][0]).toEqual({ id: 'd', back: '2027-01-05', interest: 12.5 });
});

test('one broken early comes back today', () => {
  deposits = [deposit({ maturesOn: '2027-06-01' })];
  render(<DepositsCard />);
  fireEvent.click(screen.getByRole('button', { name: /Bank A/ }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Move back to Life' }).at(-1)!);
  expect(mutate.mock.calls[0][0]).toEqual({ id: 'd', back: '2027-01-10', interest: 0 });
});

test('renewing sends only the next day, a year on', () => {
  render(<DepositsCard />);
  fireEvent.click(screen.getByRole('button', { name: /Bank A/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Renew' }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Renew' }).at(-1)!);
  expect(mutate.mock.calls[0][0]).toEqual({ id: 'd', renewTo: '2028-01-05' });
});

test('months are held to the last day, across a leap year and a year end', () => {
  expect(plusMonths('2026-08-31', 6)).toBe('2027-02-28');
  expect(plusMonths('2027-08-31', 6)).toBe('2028-02-29');
  expect(plusMonths('2028-02-29', 12)).toBe('2029-02-28');
  expect(plusMonths('2026-12-05', 1)).toBe('2027-01-05');
  expect(daysTo('2027-01-05', '2026-12-29')).toBe(7);
});
