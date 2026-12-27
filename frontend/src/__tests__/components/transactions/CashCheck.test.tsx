/** The cash check: points only at entries that would explain the gap, and keeps the balances on the device. */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { CashCheck } from '@/components/transactions/CashCheck';

let visible = true;
let splits: { data?: unknown[]; isLoading: boolean; isError: boolean };
const none = { repeated: [], unpaid_buys: [], exact: [] };
let found: Record<string, unknown> = none;
const check = jest.fn((gap?: number, _since?: string, enabled = true) =>
  ({ data: enabled ? { life: 100_000, emergency: 0, held: 0, ...(gap ? found : none) } : undefined, isError: false, refetch: jest.fn() }));
jest.mock('@/hooks/useCashCheck', () => ({ useCashCheck: (...a: [number?, string?, boolean?]) => check(...a) }));
jest.mock('@/hooks/useSplitBalances', () => ({ useSplitBalances: () => splits }));
let tier = { isPremium: true, isLoading: false, isError: false };
jest.mock('@/hooks/useAccessTier', () => ({ useAccessTier: () => tier }));
jest.mock('@/contexts/PrivacyContext', () => ({ usePrivacy: () => ({ isValueVisible: visible }) }));
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (k: string, o?: Record<string, unknown>) => (o ? `${k} ${JSON.stringify(o)}` : k) }),
}));

const KEY = 'aspiro-cash-check:u1';
const entry = (id: string) => ({ id, day: '2026-01-02', type: 'expense', amount: 5000, description: `Hotel ${id}` });

beforeAll(() => { jest.useFakeTimers(); jest.setSystemTime(new Date('2026-12-27T04:00:00Z')); });
afterAll(() => jest.useRealTimers());
beforeEach(() => {
  localStorage.clear();
  visible = true;
  tier = { isPremium: true, isLoading: false, isError: false };
  splits = { data: [], isLoading: false, isError: false };
  found = none;
  check.mockClear();
});

function enter(amount: string) {
  if (!screen.queryByLabelText(/accountAmount/)) fireEvent.click(screen.getByRole('button', { name: 'cashCheck.cash.add' }));
  fireEvent.change(screen.getByLabelText(/accountAmount/), { target: { value: amount } });
  act(() => { jest.advanceTimersByTime(600); });
}

it('says nothing about a difference until a balance is entered', () => {
  render(<CashCheck storageKey={KEY} />);
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  expect(screen.getByText('cashCheck.fillFirst')).toBeInTheDocument();
});

it('offers a match to be remembered, and later looks only after it', () => {
  const { unmount } = render(<CashCheck storageKey={KEY} />);
  enter('100000');
  expect(screen.getByRole('status')).toHaveTextContent('cashCheck.match');
  expect(screen.queryByText('cashCheck.leads')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'cashCheck.markMatched' }));
  unmount();
  render(<CashCheck storageKey={KEY} />);
  enter('90000');
  expect(check).toHaveBeenLastCalledWith(-10_000, '2026-12-20', true);
  fireEvent.click(screen.getByRole('button', { name: 'cashCheck.clearMatched' }));
  expect(check).toHaveBeenLastCalledWith(-10_000, undefined, true);
});

it('links a double entry to its edit page and a missing payment to a filled-in form', () => {
  found = {
    ...none, repeated: [[entry('a'), entry('b')]],
    unpaid_buys: [{ holding_id: 'h', symbol: 'VT', day: '2026-01-05', cost: 45000.4, description: 'Buy VT ×10 @ 140.00 USD' }],
  };
  render(<CashCheck storageKey={KEY} />);
  enter('55000');
  expect(screen.getByRole('link', { name: /Hotel b/ })).toHaveAttribute('href', '/transactions/edit/b?returnTo=%2Ftransactions%2Freconcile');
  const add = new URL(screen.getByRole('link', { name: /Buy VT/ }).getAttribute('href')!, 'http://x').searchParams;
  expect(Object.fromEntries(add)).toEqual({
    type: 'expense', amount: '45000', currency: 'TWD', description: 'Buy VT ×10 @ 140.00 USD', category: 'Investment Purchase',
    date: '2026-01-05', returnTo: '/transactions/reconcile',
  });
});

it('adjusts by the gap, on the side it is on, outside the user’s own spending', () => {
  render(<CashCheck storageKey={KEY} />);
  enter('101500');
  const link = screen.getByRole('link', { name: 'cashCheck.adjust' }).getAttribute('href')!;
  expect(Object.fromEntries(new URL(link, 'http://x').searchParams)).toMatchObject({ type: 'income', amount: '1500', passThrough: '1' });
});

it('counts what a partner still owes, and warns when that could not be read', () => {
  splits = { data: [{ balances: [{ currency: 'TWD', net: 400 }] }], isLoading: false, isError: false };
  const { unmount } = render(<CashCheck storageKey={KEY} />);
  enter('99600');
  expect(screen.getByRole('status')).toHaveTextContent('cashCheck.match');
  unmount();
  splits = { data: undefined, isLoading: false, isError: true };
  const failed = render(<CashCheck storageKey={KEY} />);
  expect(screen.getByRole('alert')).toHaveTextContent('cashCheck.splitsFailed');
  failed.unmount();
  // The tier failed to load, so the balances were never asked for.
  splits = { data: undefined, isLoading: false, isError: false };
  tier = { isPremium: false, isLoading: false, isError: true };
  render(<CashCheck storageKey={KEY} />);
  expect(screen.getByRole('alert')).toHaveTextContent('cashCheck.splitsFailed');
});

it('hides every amount when privacy is on', () => {
  localStorage.setItem(KEY, JSON.stringify({ accounts: [{ id: '1', name: 'Bank', amount: '87654', kind: 'cash' }] }));
  visible = false;
  const { container } = render(<CashCheck storageKey={KEY} />);
  const shown = container.textContent + [...container.querySelectorAll('input')].map((i) => i.value).join(' ');
  expect(shown).not.toMatch(/87,?654|100,?000|12,?346/);
});

it('lets a balance be typed with privacy on, and hides it once left', () => {
  visible = false;
  render(<CashCheck storageKey={KEY} />);
  fireEvent.click(screen.getByRole('button', { name: 'cashCheck.cash.add' }));
  const input = screen.getByLabelText(/accountAmount/);
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: '5' } });
  fireEvent.change(input, { target: { value: '50' } });
  expect(input).toHaveValue('50');
  fireEvent.blur(input);
  expect(screen.queryByLabelText(/accountAmount/)).not.toBeInTheDocument();
});
