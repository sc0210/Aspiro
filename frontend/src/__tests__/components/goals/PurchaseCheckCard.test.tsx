/** "Can I afford it?": asked from real cash, plans remembered per account, amounts hidden when privacy is on. */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { PurchaseCheckCard } from '@/components/goals/PurchaseCheckCard';

let visible = true;
let userId = 'u1';
let trends: unknown[] = [];
let trendsFailed = false;
let stats: { life_wallet: number; emergency_wallet: number } | undefined;
const dashboard = jest.fn(() => ({ data: stats && { data: { stats } }, isLoading: false }));
jest.mock('@/hooks/useOptimizedDashboard', () => ({ useOptimizedDashboard: () => dashboard() }));
jest.mock('@/hooks/useYearOfMonths', () => ({ useYearOfMonths: () => ({ data: trends, isLoading: false, isError: trendsFailed }) }));
jest.mock('@/hooks/useAppMode', () => ({ useAppMode: () => ({ isDemo: false, user: { id: userId } }) }));
jest.mock('@/contexts/PrivacyContext', () => ({ usePrivacy: () => ({ isValueVisible: visible }) }));
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (k: string, o?: Record<string, unknown>) => (o ? `${k} ${JSON.stringify(o)}` : k),
    i18n: { language: 'en-US' },
  }),
}));

beforeAll(() => { jest.useFakeTimers(); jest.setSystemTime(new Date(2026, 11, 26)); });
afterAll(() => jest.useRealTimers());
beforeEach(() => {
  localStorage.clear();
  jest.setSystemTime(new Date(2026, 11, 26));
  trendsFailed = false;
  visible = true;
  userId = 'u1';
  stats = { life_wallet: 700_000, emergency_wallet: 300_000 };
  trends = [{ month: '2026-11', income: 0, expenses: 0, ownIncome: 50_000, livingExpenses: 40_000 }];
  dashboard.mockClear();
});

const open = () => fireEvent.click(screen.getByRole('button', { name: /purchase\.title/ }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

it('fetches nothing until it is opened', () => {
  render(<PurchaseCheckCard />);
  expect(dashboard).not.toHaveBeenCalled();
  open();
  expect(dashboard).toHaveBeenCalled();
});

it('goes from affordable to short as the price grows', () => {
  render(<PurchaseCheckCard />);
  open();
  type('purchase.amount', '100000');
  expect(screen.getByRole('status')).toHaveTextContent('purchase.verdict.ok');
  type('purchase.amount', '900000');
  expect(screen.getByRole('status')).toHaveTextContent('purchase.verdict.dips');
  type('purchase.amount', '5000000');
  expect(screen.getByRole('status')).toHaveTextContent('purchase.verdict.short');
});

it('a known plan changes the answer, survives a reload, and stays with its account', () => {
  const { unmount } = render(<PurchaseCheckCard />);
  open();
  type('purchase.amount', '100000');
  type('purchase.itemName', 'Pay off loan');
  type('purchase.itemAmount', '800000');
  fireEvent.click(screen.getByRole('button', { name: 'purchase.add' }));
  expect(screen.getByRole('status')).toHaveTextContent('purchase.verdict.dips');
  unmount();

  const again = render(<PurchaseCheckCard />);
  open();
  expect(within(screen.getByRole('list')).getByText('Pay off loan')).toBeInTheDocument();
  again.unmount();

  userId = 'u2';
  render(<PurchaseCheckCard />);
  open();
  expect(screen.queryByText('Pay off loan')).toBeNull();
});

it('without any spending on record it asks for it instead of saying yes', () => {
  trends = [];
  render(<PurchaseCheckCard />);
  open();
  type('purchase.amount', '100000');
  expect(screen.getByRole('status')).toHaveTextContent('purchase.needSpending');
  type('purchase.spending', '40000');
  expect(screen.getByRole('status')).toHaveTextContent('purchase.verdict');
});

it('failed records are an error, not a month of zeros', () => {
  trendsFailed = true;
  localStorage.setItem('aspiro-cash-plan:u1', JSON.stringify({ items: [], spending: 40_000 }));
  render(<PurchaseCheckCard />);
  open();
  expect(screen.getByRole('alert')).toHaveTextContent('purchase.failed');
});

it('left open into the next month, a purchase set for the old one moves to this one', () => {
  render(<PurchaseCheckCard />);
  open();
  type('purchase.month', '2026-12');
  jest.setSystemTime(new Date(2027, 0, 2));
  type('purchase.amount', '100000');
  expect(screen.getByLabelText('purchase.month')).toHaveValue('2027-01');
  expect(screen.getByRole('status')).toHaveTextContent('purchase.verdict.ok');
});

it('a monthly plan starts next month at the earliest', () => {
  render(<PurchaseCheckCard />);
  open();
  type('purchase.itemMonth', '2026-12');
  type('purchase.itemFlow', 'out-monthly');
  expect(screen.getByLabelText('purchase.itemMonth')).toHaveValue('2027-01');
});

it('hides balances with privacy on, and says so when they cannot be read', () => {
  visible = false;
  const { container, unmount } = render(<PurchaseCheckCard />);
  open();
  type('purchase.amount', '100000');
  expect(container.textContent).not.toMatch(/1,000,000|50,000|40,000/);
  unmount();

  stats = undefined;
  render(<PurchaseCheckCard />);
  open();
  expect(screen.getByRole('alert')).toHaveTextContent('purchase.failed');
});
