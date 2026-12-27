/** The budget page: what is left, what a line follows, and a form that sends only what the line can carry. */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BudgetPage } from '@/components/budget/BudgetPage';
import { ApiError } from '@/lib/api-client';
import type { BudgetOverview } from '@/services/budgetService';

let data: BudgetOverview;
let isDemo = false;
let visible = true;
const save = jest.fn();
const remove = jest.fn();
const toastError = jest.fn();
jest.mock('react-hot-toast', () => ({ __esModule: true, default: { error: (...a: unknown[]) => toastError(...a) } }));
jest.mock('@/hooks/useBudget', () => ({
  useBudget: () => ({ data, isError: false, refetch: jest.fn() }),
  useBudgetActions: () => ({ save: { mutateAsync: save, isPending: false }, remove: { mutateAsync: remove, isPending: false } }),
}));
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
  data = {
    month: '2026-12', cash: 1_000_000, income: 50_000, income_id: 'inc', typical_income: 48_000, invest: null, invest_id: null, invested: 0,
    lines: [
      { id: 'gym', kind: 'month', name: 'Coach', amount: 6000, spent: 1500, category: 'Healthcare', subcategory: 'Fitness', tag: null, is_priority: true },
      { id: 'wed', kind: 'total', name: 'Wedding', amount: 400_000, spent: 35_000, category: null, subcategory: null, tag: 'wedding', is_priority: false },
    ],
    other_spent: 4000, typical_other: 5000, typical: { Dining: 9_400 },
  };
});

const submit = async () => { await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'budget.form.save' })); }); };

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
  render(<BudgetPage />);
  fireEvent.click(screen.getByRole('button', { name: 'budget.add' }));
  expect(screen.getByRole('button', { name: 'budget.form.save' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('budget.form.follows'), { target: { value: 'Healthcare|Fitness' } });
  expect(screen.getByLabelText('budget.form.name')).toHaveValue('Fitness');
  fireEvent.change(screen.getByLabelText('budget.form.amount'), { target: { value: '6000' } });
  fireEvent.click(screen.getByRole('checkbox'));
  await submit();
  expect(save).toHaveBeenCalledWith({ id: undefined, body: {
    kind: 'month', amount: 6000, name: 'Fitness', is_priority: true, category: 'Healthcare', subcategory: 'Fitness', tag: null,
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

it('hides every amount when privacy is on', () => {
  visible = false;
  const { container } = render(<BudgetPage />);
  expect(container.textContent).not.toMatch(/\d,\d{3}/);
});
