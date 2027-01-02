/** The budget page: what is left, what a line follows, and a form that sends only what the line can carry. */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BudgetPage } from '@/components/budget/BudgetPage';
import { ApiError } from '@/lib/api-client';
import type { BudgetOverview } from '@/services/budgetService';

let data: BudgetOverview;
let isDemo = false;
let visible = true;
let wide = false;
const save = jest.fn();
const remove = jest.fn();
const toastError = jest.fn();
jest.mock('react-hot-toast', () => ({ __esModule: true, default: { error: (...a: unknown[]) => toastError(...a) } }));
jest.mock('@/hooks/useBudget', () => ({
  useBudget: () => ({ data, isError: false, refetch: jest.fn() }),
  useBudgetActions: () => ({ save: { mutateAsync: save, isPending: false }, remove: { mutateAsync: remove, isPending: false } }),
}));
jest.mock('@/hooks/useMediaQuery', () => ({ useIsWide: () => wide }));
jest.mock('next/dynamic', () => ({ __esModule: true, default: () => () => <div data-testid="pace" /> })); // the chart
jest.mock('@/hooks/useAppMode', () => ({ useAppMode: () => ({ isDemo }) }));
jest.mock('@/contexts/PrivacyContext', () => ({ usePrivacy: () => ({ isValueVisible: visible }) }));
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (k: string, o?: string | Record<string, unknown>) =>
      (typeof o === 'string' ? k : o && 'defaultValue' in o ? o.defaultValue : o ? `${k} ${JSON.stringify(o)}` : k),
  }),
}));

beforeEach(() => {
  jest.clearAllMocks();
  save.mockResolvedValue({});
  remove.mockResolvedValue({});
  isDemo = false;
  visible = true;
  wide = false;
  data = {
    month: '2026-12', cash: 1_000_000, income: 50_000, income_id: 'inc', typical_income: 48_000, invest: null, invest_id: null, invested: 0,
    lines: [
      { id: 'gym', kind: 'month', name: 'Coach', amount: 6000, spent: 1500, category: 'Healthcare', subcategory: 'Fitness', tag: null, is_priority: true, from_savings: false, history: [5000, 7000, 6000] },
      { id: 'wed', kind: 'total', name: 'Wedding', amount: 400_000, spent: 35_000, category: null, subcategory: null, tag: 'wedding', is_priority: false, from_savings: false, history: [0, 0, 0] },
    ],
    other_spent: 4000, year_over: 0, typical_other: 5000, typical: { Dining: 9_400, 'group:food': 12_600 }, typical_whole: {},
    past_year: { 'group:food': 140_000, 'group:travel': 30_000 }, past_year_whole: {},
    past_months: ['2026-09', '2026-10', '2026-11'],
    group_months: { 'group:food': [10_000, 10_000, 16_000, 9_000], 'group:other': [5_000, 7_000, 6_000, 1_500], 'group:travel': [0, 0, 0, 0] },
    daily: [500, 5_500], daily_usual: [400, 6_000, 21_000],
  };
});

const submit = async () => { await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'budget.form.save' })); }); };

it('offers each group without a limit, and fills in its usual month', async () => {
  const limit = (category: string) => ({ id: category, kind: 'month' as const, name: `My ${category}`, amount: 3_000, spent: 0, category, subcategory: null, tag: null, is_priority: false, from_savings: false, history: [] });
  data.lines.push(limit('Housing'), limit('Entertainment'), limit('Gift'), limit('group:travel'));
  render(<BudgetPage />);
  // A group stays until all of it has a limit; one on a detail (Fitness) leaves it whole.
  expect(screen.getByRole('button', { name: /form\.groups\.housing/ })).toHaveTextContent(/housingHousing.*Utilities.*budget\.widens/);
  expect(screen.queryByRole('button', { name: /^transactions:form\.groups\.(fun|travel)/ })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /form\.groups\.other/ })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /form\.groups\.food/ }));
  expect(screen.getByLabelText('budget.form.follows')).toHaveValue('group:food|');
  const amount = screen.getByLabelText('budget.form.amount');
  expect(amount).toHaveValue('12,600');
  // The suggestion follows the choice; it is not the next group's limit.
  fireEvent.change(screen.getByLabelText('budget.form.follows'), { target: { value: 'group:transport|' } });
  expect(amount).toHaveValue('');
  fireEvent.change(screen.getByLabelText('budget.form.follows'), { target: { value: 'group:food|' } });
  fireEvent.change(amount, { target: { value: '12600' } });
  await submit();
  expect(save).toHaveBeenCalledWith({ id: undefined, body: {
    kind: 'month', amount: 12_600, name: 'transactions:form.groups.food', is_priority: false, from_savings: false, category: 'group:food', subcategory: null, tag: null,
  } });
});

it('offers a partly limited group whole, and widens the limit it has', async () => {
  data.typical = { Housing: 8_000, 'group:housing': 500, 'group:other': 70 };
  data.typical_whole = { 'group:housing': 8_400, 'group:other': 990 };
  const line = (id: string, category: string) => ({ id, kind: 'month' as const, name: category, amount: 9_000, spent: 0, category, subcategory: null, tag: null, is_priority: true, from_savings: false, history: [] });
  data.lines = [line('rent', 'Housing'), line('health', 'Healthcare')];
  render(<BudgetPage />);
  // "Other" holds unrelated things: a new line takes the rest, and Healthcare keeps its limit.
  const other = screen.getByRole('button', { name: /^transactions:form\.groups\.other/ });
  expect(other).toHaveTextContent('NT$70');
  expect(other).not.toHaveTextContent(/Healthcare|widens/);
  const housing = screen.getByRole('button', { name: /^transactions:form\.groups\.housing/ });
  expect(housing).toHaveTextContent('8,400');
  fireEvent.click(housing);
  expect(screen.getByText(/budget\.form\.usual/)).toHaveTextContent('8,400');
  // Any other choice is a new line: the rent limit is not moved to it.
  const follows = screen.getByLabelText('budget.form.follows');
  fireEvent.change(follows, { target: { value: 'group:transport|' } });
  expect(screen.queryByRole('button', { name: 'budget.form.remove' })).not.toBeInTheDocument();
  expect(screen.getByLabelText('budget.form.amount')).toHaveValue('');
  fireEvent.change(screen.getByLabelText('budget.form.amount'), { target: { value: '70' } });
  await submit();
  expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ id: undefined, body: expect.objectContaining({ category: 'group:transport', amount: 70 }) }));
  fireEvent.click(screen.getByRole('button', { name: /^transactions:form\.groups\.housing/ }));
  fireEvent.change(screen.getByLabelText('budget.form.follows'), { target: { value: 'Utilities|' } });
  fireEvent.change(screen.getByLabelText('budget.form.follows'), { target: { value: 'group:housing|' } });
  await submit();
  expect(save).toHaveBeenCalledWith({ id: 'rent', body: {
    kind: 'month', amount: 9_000, name: 'transactions:form.groups.housing', is_priority: true, from_savings: false, category: 'group:housing', subcategory: null, tag: null,
  } });
});

it('counts what a line already takes when it is widened to its group', () => {
  data.typical = { Housing: 8_000, 'group:housing': 500 };
  data.typical_whole = { 'group:housing': 8_500 };
  data.lines = [{ id: 'rent', kind: 'month', name: 'Rent', amount: 9_000, spent: 0, category: 'Housing', subcategory: null, tag: null, is_priority: false, from_savings: false, history: [] }];
  render(<BudgetPage />);
  fireEvent.click(screen.getByRole('button', { name: /^Rent/ }));
  fireEvent.change(screen.getByLabelText('budget.form.follows'), { target: { value: 'group:housing|' } });
  expect(screen.getByText(/budget\.form\.usual/)).toHaveTextContent('8,500');
  expect(screen.getByLabelText('budget.form.amount')).toHaveValue('9,000');
});

const travel = { id: 'travel', kind: 'month' as const, name: 'Trips', amount: 4_000, spent: 0, category: 'group:travel', subcategory: null, tag: null, is_priority: true, from_savings: false, history: [] };

it('turns a monthly limit into a yearly one, and back without rounding it', async () => {
  data.lines = [{ ...travel, amount: 4_001 }];
  render(<BudgetPage />);
  fireEvent.click(screen.getByRole('button', { name: /Trips/ }));
  fireEvent.click(screen.getByRole('radio', { name: 'budget.form.per.year' }));
  expect(screen.getByLabelText('budget.form.amountYear')).toHaveValue('48,012');
  expect(screen.getByText(/budget\.form\.pastYear/)).toHaveTextContent('30,000');
  fireEvent.click(screen.getByRole('radio', { name: 'budget.form.per.month' }));
  expect(screen.getByLabelText('budget.form.amount')).toHaveValue('4,001');
  fireEvent.click(screen.getByRole('radio', { name: 'budget.form.per.year' }));
  await submit();
  expect(save).toHaveBeenCalledWith({ id: 'travel', body: expect.objectContaining({ kind: 'year', amount: 48_012, category: 'group:travel' }) });
});

it('a new yearly limit takes the place of the monthly one on the same spending', async () => {
  data.lines = [travel];
  render(<BudgetPage />);
  fireEvent.click(screen.getByRole('button', { name: 'budget.addYearly' }));
  const follows = screen.getByLabelText('budget.form.follows');
  fireEvent.change(follows, { target: { value: 'group:food|' } });
  expect(screen.getByLabelText('budget.form.amountYear')).toHaveValue('140,000');
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  // A suggestion follows the period too.
  fireEvent.click(screen.getByRole('radio', { name: 'budget.form.per.month' }));
  expect(screen.getByLabelText('budget.form.amount')).toHaveValue('12,600');
  fireEvent.click(screen.getByRole('radio', { name: 'budget.form.per.year' }));
  fireEvent.change(follows, { target: { value: 'group:travel|' } });
  expect(screen.getByRole('status')).toHaveTextContent(/replaces\.month.*Trips.*4,000/);
  expect(screen.getByRole('checkbox', { name: /budget.priority/ })).toBeChecked();  // it stays a priority unless cleared
  await submit();
  expect(save).toHaveBeenCalledWith({ id: 'travel', body: expect.objectContaining({ kind: 'year', amount: 30_000, is_priority: true }) });
});

it('never carries an amount to another period or category as it is', () => {
  data.lines = [{ ...travel, id: 'eat', name: 'Dining', category: 'Dining', amount: 9_000 }];
  render(<BudgetPage />);
  const follow = (value: string) => fireEvent.change(screen.getByLabelText('budget.form.follows'), { target: { value } });
  const per = (k: string) => fireEvent.click(screen.getByRole('radio', { name: `budget.form.per.${k}` }));
  const amount = () => screen.getByLabelText(/^budget\.form\.amount/);
  // Widened, switched to a year, away and back: still the saved limit, for a year.
  fireEvent.click(screen.getByRole('button', { name: /^transactions:form\.groups\.food/ }));
  per('year'); follow('group:travel|'); follow('group:food|');
  expect(amount()).toHaveValue('108,000');
  fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }));
  // No usual month for travel: its yearly figure over 12, but food's own once that is chosen.
  data.lines = [];
  fireEvent.click(screen.getByRole('button', { name: 'budget.addYearly' }));
  follow('group:travel|'); per('month');
  expect(amount()).toHaveValue('2,500');
  follow('group:food|');
  expect(amount()).toHaveValue('12,600');
  // A typed amount comes back as it was typed.
  per('year');
  fireEvent.change(amount(), { target: { value: '100000' } });
  per('month'); per('year');
  expect(amount()).toHaveValue('100,000');
});

it('knows the whole of a group whose only category had the limit', () => {
  data.lines = [{ ...travel, name: 'Shop', category: 'Shopping' }];
  data.past_year_whole = { 'group:shopping': 80_000 };
  render(<BudgetPage />);
  fireEvent.click(screen.getByRole('button', { name: 'budget.addYearly' }));
  fireEvent.change(screen.getByLabelText('budget.form.follows'), { target: { value: 'group:shopping|' } });
  expect(screen.getByLabelText('budget.form.amountYear')).toHaveValue('80,000');
});

it('lists yearly limits apart, sets a twelfth aside, and does not offer their group again', () => {
  data.lines = [{ ...travel, kind: 'year', amount: 60_000, spent: 61_000 }];
  data.year_over = 1_000;
  render(<BudgetPage />);
  expect(screen.getByText('budget.setAside').closest('div')).toHaveTextContent('5,000');
  expect(screen.getByText(/budget\.yearly .*2026/)).toBeInTheDocument();
  expect(screen.getByText('budget.left').nextSibling).toHaveTextContent('40,000');
  expect(screen.queryByRole('button', { name: /^transactions:form\.groups\.travel/ })).not.toBeInTheDocument();
});

it('keeps a limit on a category that is now offered as its group', () => {
  data.lines = [{ id: 'shop', kind: 'month', name: 'Shop', amount: 5_000, spent: 0, category: 'Shopping', subcategory: null, tag: null, is_priority: false, from_savings: false, history: [] }];
  render(<BudgetPage />);
  fireEvent.click(screen.getByRole('button', { name: /^Shop/ }));
  expect(screen.getByLabelText('budget.form.follows')).toHaveValue('Shopping|');
});

it('shows what is left after the limits and everything without one', () => {
  render(<BudgetPage />);
  expect(screen.getByText('budget.left').nextSibling).toHaveTextContent('40,000');
  expect(screen.getByRole('button', { name: /budget\.priority.*Coach/ })).toBeInTheDocument();
});

it('says a month over income draws on savings', () => {
  data = { ...data, income: 8_000 };
  render(<BudgetPage />);
  expect(screen.getByText('budget.short').nextSibling).toHaveTextContent('2,000');
  // Its only line is a priority, so nothing is suggested for trimming.
  expect(screen.getByRole('status')).toHaveTextContent(/^budget\.shortHint$/);
});

it('adds a limit on a detail, named after it, as a priority', async () => {
  data.lines = [];
  render(<BudgetPage />);
  fireEvent.click(screen.getByRole('button', { name: 'budget.add' }));
  expect(screen.getByRole('button', { name: 'budget.form.save' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('budget.form.follows'), { target: { value: 'Healthcare|Fitness' } });
  expect(screen.getByLabelText('budget.form.name')).toHaveValue('Fitness');
  fireEvent.change(screen.getByLabelText('budget.form.amount'), { target: { value: '6000' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /budget.priority/ }));
  await submit();
  expect(save).toHaveBeenCalledWith({ id: undefined, body: {
    kind: 'month', amount: 6000, name: 'Fitness', is_priority: true, from_savings: false, category: 'Healthcare', subcategory: 'Fitness', tag: null,
  } });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('drops a name it filled in once a tag is followed instead', () => {
  render(<BudgetPage />);
  fireEvent.click(screen.getByRole('button', { name: 'budget.add' }));
  const follows = screen.getByLabelText('budget.form.follows');
  fireEvent.change(follows, { target: { value: 'Healthcare|Fitness' } });
  fireEvent.change(follows, { target: { value: '#' } });
  expect(screen.getByLabelText('budget.form.name')).toHaveValue('');
  fireEvent.change(follows, { target: { value: 'Dining|' } });
  expect(screen.getByLabelText('budget.form.name')).toHaveValue('Dining');
});

it('lets a set income go back to the usual month, but has nothing to clear before one is set', async () => {
  render(<BudgetPage />);
  fireEvent.click(screen.getByRole('button', { name: 'budget.editInvest' }));
  expect(screen.queryByRole('button', { name: 'budget.form.remove' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }));
  fireEvent.click(screen.getByRole('button', { name: 'budget.editIncome' }));
  fireEvent.click(screen.getByRole('button', { name: 'budget.form.remove' }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'budget.form.confirmRemove' })); });
  expect(remove).toHaveBeenCalledWith('inc');
});

it('keeps a typed name when the choice changes, and shows the usual month of a category', () => {
  render(<BudgetPage />);
  fireEvent.click(screen.getByRole('button', { name: 'budget.add' }));
  fireEvent.change(screen.getByLabelText('budget.form.name'), { target: { value: 'Eating' } });
  fireEvent.change(screen.getByLabelText('budget.form.follows'), { target: { value: 'Dining|' } });
  expect(screen.getByLabelText('budget.form.name')).toHaveValue('Eating');
  expect(screen.getByText(/budget\.form\.usual/)).toHaveTextContent('9,400');
});

it('follows a one-off plan by its tag, and asks before deleting it', async () => {
  render(<BudgetPage />);
  fireEvent.click(screen.getByRole('button', { name: /Wedding/ }));
  expect(screen.getByLabelText('budget.form.tag')).toHaveValue('wedding');
  fireEvent.click(screen.getByRole('button', { name: 'budget.form.remove' }));
  expect(remove).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'budget.form.confirmRemove' })); });
  expect(remove).toHaveBeenCalledWith('wed');
});

it('keeps the form open and gives the reason when a save is refused', async () => {
  save.mockRejectedValue(new ApiError('“Food” already follows the same spending.', 422));
  render(<BudgetPage />);
  fireEvent.click(screen.getByRole('button', { name: 'budget.editInvest' }));
  fireEvent.change(screen.getByLabelText('budget.form.amount'), { target: { value: '30000' } });
  await submit();
  await waitFor(() => expect(toastError).toHaveBeenCalledWith('“Food” already follows the same spending.'));
  expect(within(screen.getByRole('dialog')).getByLabelText('budget.form.amount')).toHaveValue('30,000');
});

it('is read-only in demo mode', () => {
  isDemo = true;
  render(<BudgetPage />);
  expect(screen.getByRole('note')).toHaveTextContent('budget.demo');
  expect(screen.queryAllByRole('button')).toHaveLength(0);
});

it.each([false, true])('hides every amount when privacy is on (two columns: %s)', (two) => {
  wide = two;
  visible = false;
  const { container } = render(<BudgetPage />);
  expect(container.textContent).not.toMatch(/\d,\d{3}/);
});

it('adds the pace, the months behind each limit and a table of the groups where there is room', () => {
  wide = true;
  render(<BudgetPage />);
  expect(screen.getByTestId('pace')).toBeInTheDocument();
  // By the second day 5,500 against a usual 6,000; the plan is the limits and what usually goes unfollowed.
  expect(screen.getByText(/budget\.pace\.less.*"day":2.*5,500.*500/)).toBeInTheDocument();
  expect(screen.getByText(/budget\.pace\.hint.*11,000/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Coach.*history\.average.*6,000.*history\.over.*"count":1/ })).toBeInTheDocument();

  const rows = within(screen.getByRole('table')).getAllByRole('row').map((row) => row.textContent);
  expect(rows).toHaveLength(4); // the head, two groups with spending (the dearest first), the total
  expect(rows[1]).toMatch(/food.*10,000.*10,000.*16,000.*9,000.*12,000/);
  expect(rows[3]).toMatch(/total.*15,000.*17,000.*22,000.*10,500.*18,000/);
  expect(screen.getByRole('cell', { name: /16,000/ })).toHaveClass('font-semibold');
  expect(screen.getByRole('cell', { name: /\D7,000/ })).not.toHaveClass('font-semibold');
});

it('leaves the analysis out before a month is finished', () => {
  wide = true;
  data = { ...data, past_months: [], daily_usual: [], group_months: { 'group:food': [900] } };
  const { unmount } = render(<BudgetPage />);
  expect(screen.queryByTestId('pace')).not.toBeInTheDocument();
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Coach/ })).toBeInTheDocument();
  unmount();
  // Months without spending leave no empty card either.
  data = { ...data, past_months: ['2026-11'], group_months: {} };
  render(<BudgetPage />);
  expect(screen.queryByText('budget.history.title')).not.toBeInTheDocument();
});

it('keeps the phone page as it was', () => {
  render(<BudgetPage />);
  expect(screen.queryByTestId('pace')).not.toBeInTheDocument();
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  expect(screen.queryByText(/budget\.(history|pace)/)).not.toBeInTheDocument();
});

it('moves a limit paid from savings out of the month, and keeps it in the plan', async () => {
  data.lines = [
    { id: 'loan', kind: 'month', name: 'Loan', amount: 20_000, spent: 20_000, category: 'group:loan', subcategory: null, tag: null, is_priority: false, from_savings: false, history: [] },
  ];
  const { rerender } = render(<BudgetPage />);
  expect(screen.getByText(/^−NT\$20,000$/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Loan/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: /paidFromSavings/ }));
  await submit();
  expect(save).toHaveBeenCalledWith({ id: 'loan', body: expect.objectContaining({ kind: 'month', from_savings: true }) });
  data.lines[0].from_savings = true;
  rerender(<BudgetPage />);
  expect(screen.queryByText(/^−NT\$20,000$/)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Loan/ })).toBeInTheDocument();
});

it('says when the income set is above what has been coming in', () => {
  const { unmount } = render(<BudgetPage />);
  expect(screen.queryByText(/budget.incomeAbove/)).not.toBeInTheDocument(); // 50,000 against 48,000
  unmount();
  data.income = 60_000;
  render(<BudgetPage />);
  expect(screen.getByText(/budget.incomeAbove/)).toHaveTextContent(/48,000.*12,000/);
});

it('a new line on other spending does not take after the limit the form was opened on', async () => {
  data.lines = [{ id: 'rent', kind: 'month', name: 'Rent', amount: 9_000, spent: 0, category: 'Housing', subcategory: null, tag: null, is_priority: true, from_savings: true, history: [] }];
  render(<BudgetPage />);
  fireEvent.click(screen.getByRole('button', { name: /form\.groups\.housing/ }));
  expect(screen.getByRole('checkbox', { name: /paidFromSavings/ })).toBeChecked();
  fireEvent.change(screen.getByLabelText('budget.form.follows'), { target: { value: 'group:food|' } });
  expect(screen.getByRole('checkbox', { name: /paidFromSavings/ })).not.toBeChecked();
  expect(screen.getByRole('checkbox', { name: /budget.priority/ })).not.toBeChecked();
});
