/** What a goal's "spent" is made of, each row leading to its entry and back to the goals page. */
import { render, screen } from '@testing-library/react';
import { GoalSpendingList } from '@/components/goals/GoalSpendingList';
import { safeReturnTo } from '@/lib/transactions/returnTo';

let result: { data?: unknown[]; isError?: boolean } = {};
let visible = true;
jest.mock('@/hooks/useGoals', () => ({ useGoalSpending: () => result }));
jest.mock('@/contexts/PrivacyContext', () => ({ usePrivacy: () => ({ isValueVisible: visible }) }));

const rows = [{ id: 't1', description: 'Rent', amount: '1800.00', currency: 'TWD', transactionDate: '2026-11-25' }];
beforeEach(() => { visible = true; result = { data: rows }; });

it('links each expense to its entry, and the entry back here', () => {
  render(<GoalSpendingList goalId="g1" />);
  const link = screen.getByRole('link');
  expect(link).toHaveTextContent(/2026-11-25.*Rent.*1,800/);
  expect(link).toHaveAttribute('href', '/transactions/edit/t1?returnTo=%2Fgoals');
  expect(safeReturnTo('/goals')).toBe('/goals');
  expect(safeReturnTo('/goalsx')).toBe('/transactions');
});

it('hides the amount with privacy on', () => {
  visible = false;
  render(<GoalSpendingList goalId="g1" />);
  expect(screen.getByRole('link')).not.toHaveTextContent('1,800');
});

it('shows nothing without spending, but says when it could not load', () => {
  result = { data: [] };
  const { container, rerender } = render(<GoalSpendingList goalId="g1" />);
  expect(container).toBeEmptyDOMElement();
  result = { isError: true };
  rerender(<GoalSpendingList goalId="g1" />);
  expect(screen.getByRole('alert')).toBeInTheDocument();
});
