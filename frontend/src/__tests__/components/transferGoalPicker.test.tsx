/**
 * Naming the goal a transfer's money is for.
 *
 * Harm when broken: a deposit made with a goal's money is set aside twice (free cash
 * reads too low), or one coming back leaves its goal thinking it is still away.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { CashFields, transferGoals } from '@/components/transactions/TransactionFormFields';

const GOALS = [
  { id: 'house', title: 'House', status: 'active', reservedAmount: '30000.00', parkedAmount: '0.00' },
  { id: 'loan', title: 'Loan', status: 'active', reservedAmount: '0.00', parkedAmount: '50000.00' },
  { id: 'fund', title: 'Emergency', status: 'active', tracksEmergency: true },
  { id: 'old', title: 'Old', status: 'cancelled', parkedAmount: '10' },
];
const CASH = { available: 5000, reserved: 30000, emergencyBalance: 60000, emergencyForGoals: 50000 };

function show(fields = {}, lifeCash: typeof CASH | null = CASH) {
  const onChange = jest.fn();
  const formData = {
    type: 'transfer', amount: '', currency: 'TWD', description: '', category: '', paymentMethod: '',
    walletType: 'life', fromWallet: 'life', toWallet: 'emergency', date: '2026-01-05', tags: [], loanId: '', goalId: '', ...fields,
  };
  render(<CashFields idPrefix="t" formData={formData} errors={{}} onChange={onChange} onTagsChange={jest.fn()}
    activeLoans={[]} lifeCash={lifeCash} depositGoals={transferGoals(GOALS, formData.fromWallet)} />);
  return onChange;
}

test('a deposit can be for any open goal, one coming back only for a goal that has one', () => {
  expect(transferGoals(GOALS, 'life').map((g) => [g.id, g.held])).toEqual([['house', 30000], ['loan', 0]]);
  expect(transferGoals(GOALS, 'emergency').map((g) => [g.id, g.held])).toEqual([['loan', 50000]]);
  // An edited transfer's own goal is always offered.
  expect(transferGoals(GOALS, 'emergency', 'house').map((g) => g.id)).toEqual(['house', 'loan']);
});

test('picking a goal reports it, and turning the transfer round drops it', () => {
  const onChange = show({ goalId: 'loan' });
  fireEvent.click(screen.getByRole('button', { name: /House/ }));
  expect(onChange).toHaveBeenCalledWith('goalId', 'house');
  onChange.mockClear();
  // Already From Life: tapping it again changes nothing.
  const [fromLife, fromEmergency] = screen.getAllByRole('button', { name: /Life|Emergency/i });
  fireEvent.click(fromLife);
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(fromEmergency);
  expect(onChange).toHaveBeenCalledWith('goalId', '');
  expect(onChange).toHaveBeenCalledWith('fromWallet', 'emergency');
});

test('warns when the money looks like a goal\'s and none is named', () => {
  show({ fromWallet: 'emergency', toWallet: 'life', amount: '10001' });
  expect(screen.getByRole('status')).toBeInTheDocument();
});

test('warns when a goal lacks more than is free, and claims nothing it cannot work out', () => {
  show({ goalId: 'loan', amount: '5000' });
  expect(screen.queryByRole('status')).toBeNull();
  show({ goalId: 'loan', amount: '5001' });
  expect(screen.getByRole('status')).toBeInTheDocument();
  show({ goalId: 'loan', amount: '1000', currency: 'USD' });
  expect(screen.getByText(/Whatever is not yet set aside/)).toBeInTheDocument();
});

test('says nothing alarming within what is free, or without the figures (an edit)', () => {
  show({ amount: '5000' });
  expect(screen.queryByRole('status')).toBeNull();
  show({ amount: '999999' }, null);
  expect(screen.queryByRole('status')).toBeNull();
});
