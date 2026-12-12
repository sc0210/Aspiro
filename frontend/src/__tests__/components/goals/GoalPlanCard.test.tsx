/** The goal plan card: real saving pace, goals in funding order, and the what-if slider. */
import { fireEvent, render, screen } from '@testing-library/react';
import { GoalPlanCard } from '@/components/goals/GoalPlanCard';
import type { Goal } from '@/hooks/useGoals';
import type { MonthlyTrend } from '@/services/reportsService';

let trends: MonthlyTrend[] | null = null;
let visible = true;
jest.mock('@/hooks/useYearOfMonths', () => ({
  useYearOfMonths: () => ({ data: trends, isLoading: false, isError: false }),
}));
jest.mock('@/contexts/PrivacyContext', () => ({ usePrivacy: () => ({ isValueVisible: visible }) }));
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  // Key plus its options, so a test can read which sentence and which figures were chosen.
  useTranslation: () => ({
    t: (k: string, o?: Record<string, unknown>) => (o ? `${k} ${JSON.stringify(o)}` : k),
    i18n: { language: 'en-US' },
  }),
}));

const month = (key: string, saved: number): MonthlyTrend => ({
  month: key, income: 100_000, expenses: 100_000 - saved, net: saved, amount: 100_000 - saved,
  ownIncome: 100_000, livingExpenses: 100_000 - saved,
});
const goal = (id: string, extra: Partial<Goal>): Goal => ({
  id, title: id, priority: 'medium', status: 'active', currency: 'TWD', currentAmount: 0, targetAmount: 0,
  category: 'savings', ...extra,
} as Goal);

beforeAll(() => { jest.useFakeTimers(); jest.setSystemTime(new Date(2026, 11, 13)); });
afterAll(() => jest.useRealTimers());
beforeEach(() => {
  visible = true;
  trends = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'].map((m) => month(m, 50_000));
});

const goals = [
  goal('House', { priority: 'medium', targetAmount: 1_000_000, currentAmount: 100_000, targetDate: '2030-12-31' }),
  goal('Wedding', { priority: 'high', targetAmount: 500_000, currentAmount: 200_000, targetDate: '2027-03-31' }),
];

it('lists goals in funding order with their dates at the real pace, and celebrates the streak', () => {
  render(<GoalPlanCard goals={goals} />);
  const rows = screen.getAllByRole('listitem').map((li) => li.textContent);
  // Wedding first (high priority): 300k at 50k a month is six months, so June 2027, three months past March.
  expect(rows[0]).toContain('Wedding');
  expect(rows[0]).toContain('plan.status.late {"date":"Jun 2027","count":3}');
  // House next: 300k + 900k = 24 months, December 2028, well before 2030.
  expect(rows[1]).toContain('House');
  expect(rows[1]).toContain('plan.status.onTrack {"date":"Dec 2028"}');
  expect(screen.getByText(/plan\.streak \{"count":6\}/)).toBeInTheDocument();
  expect(screen.getByText(/plan\.paceSaving/)).toHaveTextContent('"count":6');
});

it('saving more on the slider moves every date earlier', () => {
  render(<GoalPlanCard goals={goals} />);
  fireEvent.change(screen.getByRole('slider'), { target: { value: '25000' } });
  // 75k a month: the wedding's 300k takes four months, April 2027, one month late.
  expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('plan.status.late {"date":"Apr 2027","count":1}');
  expect(screen.getByLabelText(/plan\.whatIf/)).toHaveValue('25000');
});

it('a month in the red says so, and goals wait instead of getting dates', () => {
  trends = [month('2026-10', -60_000), month('2026-11', -80_000)];
  render(<GoalPlanCard goals={goals} />);
  expect(screen.getByText(/plan\.paceShort/)).toBeInTheDocument();
  expect(screen.getAllByText('plan.status.stalled')).toHaveLength(2);
  expect(screen.queryByText(/plan\.streak/)).toBeNull();
});

it('hides amounts behind the privacy switch, never the dates', () => {
  visible = false;
  render(<GoalPlanCard goals={goals} />);
  expect(screen.getByText(/plan\.paceSaving/)).toHaveTextContent('"amount":"••••"');
  expect(screen.getAllByRole('listitem')[1]).toHaveTextContent('Dec 2028');
});

it('renders nothing without a TWD goal to plan', () => {
  const { container } = render(<GoalPlanCard goals={[goal('Trip', { currency: 'USD', targetAmount: 5000 })]} />);
  expect(container).toBeEmptyDOMElement();
});

it('a good typical month does not hide a latest month in the red', () => {
  trends = [month('2026-08', 50_000), month('2026-09', 900_000), month('2026-10', 60_000), month('2026-11', -60_000)];
  render(<GoalPlanCard goals={goals} />);
  expect(screen.getByText(/plan\.lastMonthShort/)).toHaveTextContent('"amount":"NT$60,000"');
  expect(screen.queryByText(/plan\.streak/)).toBeNull();
});

it('a break-even month says so, not "spends NT$0 more"', () => {
  trends = [month('2026-10', 0), month('2026-11', 0)];
  render(<GoalPlanCard goals={goals} />);
  expect(screen.getByText(/plan\.paceEven/)).toBeInTheDocument();
  expect(screen.queryByText(/plan\.paceShort/)).toBeNull();
});
