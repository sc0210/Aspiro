/**
 * The phone list: a month at a time, filtered on the phone, and "Load more".
 *
 * The list shows the selected month's rows, read off the hero's month query and
 * narrowed by type and category without a refetch. A search looks through every
 * month on the server, where GET /transactions takes `limit` up to 200: each tap
 * once grew `limit` by 40 and sent it as is, the sixth asked for 240, got a 422,
 * and the whole list turned into an error card. Past 200 it must page through.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MobileTransactions } from '@/components/transactions/MobileTransactions';

const TOTAL = 300;
const rows = Array.from({ length: TOTAL }, (_, i) => ({
  id: `t${i}`,
  description: `row ${i}`,
  amount: 100,
  currency: 'TWD',
  type: i % 3 === 0 ? 'income' : 'expense',
  category: i % 2 === 0 ? 'Food' : 'Housing',
  walletType: 'life',
  date: new Date(Date.UTC(2026, 10, 20) - (i % 20) * 86_400_000).toISOString().slice(0, 10),
}));

type Options = { limit?: number; fetchAll?: boolean; dateRange?: unknown; search?: string; enabled?: boolean };
let mockMonthRows: typeof rows = rows;
const mockUseTransactions = jest.fn((options: Options = {}) => {
  if (options.dateRange) return { transactions: mockMonthRows, isLoading: false, isFetching: false };
  if (options.limit !== undefined && options.limit > 200) throw new Error(`limit ${options.limit} is a 422`);
  const transactions = options.fetchAll ? rows : rows.slice(0, options.limit ?? 20);
  return { transactions, isLoading: false, isFetching: false };
});
let mockParams = new URLSearchParams();
const mockReplace = jest.fn();
// One router for the page's lifetime, as Next's useRouter returns.
const mockRouter = { replace: (...args: unknown[]) => mockReplace(...args), push: jest.fn() };
jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  useSearchParams: () => mockParams,
  usePathname: () => '/transactions',
}));
jest.mock('@/hooks/useTransactions', () => ({
  useTransactions: (o: Options) => mockUseTransactions(o),
}));
// The search box's debounce is not what this is about.
jest.mock('@/hooks/useDebounce', () => ({ useDebounce: (v: unknown) => v }));
jest.mock('@/hooks/useAdmin', () => ({ useIsAdmin: () => ({ isAdmin: false }) }));
jest.mock('@/contexts/DemoContext', () => ({ useDemo: () => ({ isDemoMode: false }) }));
jest.mock('@/contexts/PrivacyContext', () => ({ usePrivacy: () => ({ isValueVisible: true }) }));
jest.mock('@/components/dashboard/BiggerScreenHint', () => ({ BiggerScreenHint: () => null }));
jest.mock('@/components/transactions/DueBillsBanner', () => ({ DueBillsBanner: () => null }));
jest.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({
    // A key without a fallback reads the real file, as the group names do.
    t: (k: string, d?: unknown) => (typeof d === 'string' ? d : (d as { defaultValue?: string })?.defaultValue
      ?? k.replace('transactions:', '').split('.').reduce<unknown>((o, part) => (o as Record<string, unknown>)?.[part],
        jest.requireActual('@/locales/en/transactions.json')) ?? k),
    i18n: { language: 'en' },
  }),
}));

const renderList = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } })}>
      <MobileTransactions />
    </QueryClientProvider>,
  );

/** The card's two sides: what was spent, then what came in. */
const sides = () => {
  const card = document.querySelector<HTMLElement>('[data-tour="tx-m-categories"]')!;
  const [spending, income] = within(card).getAllByRole('list');
  return { card, spending: within(spending), income: within(income), scroller: spending.parentElement!.parentElement! };
};

const shown = () => screen.queryAllByText(/^row \d+$/).length;

beforeEach(() => {
  mockMonthRows = rows;
  mockParams = new URLSearchParams();
  mockUseTransactions.mockClear();
  mockReplace.mockClear();
});

describe('MobileTransactions from a link', () => {
  it('opens the month, type and category the link asks for, as /review sends them', () => {
    mockParams = new URLSearchParams('range=custom&from=2026-11-01&to=2026-11-30&type=expense&category=Housing');
    renderList();

    const hero = mockUseTransactions.mock.calls.map(([o]) => o).find((o) => o?.dateRange) as
      | { dateRange: { start: Date; end: Date } }
      | undefined;
    expect(hero?.dateRange.start).toEqual(new Date(2026, 10, 1));
    expect(hero?.dateRange.end).toEqual(new Date(2026, 10, 30));
    expect(screen.getByRole('button', { name: 'Expense', pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop filtering by {{category}}' })).toBeInTheDocument();
  });

  it('follows a bare /transactions from the nav, back to this month and no filters', () => {
    mockParams = new URLSearchParams('range=custom&from=2026-08-01&to=2026-08-31&type=expense');
    const { rerender } = renderList();
    expect(screen.getByRole('button', { name: 'Expense', pressed: true })).toBeInTheDocument();
    mockReplace.mockClear();

    mockParams = new URLSearchParams();
    rerender(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } })}>
        <MobileTransactions />
      </QueryClientProvider>,
    );

    expect(screen.getByRole('button', { name: 'All', pressed: true })).toBeInTheDocument();
    // …and does not write the August view back over it.
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('writes a month change to the URL, so an edit comes back to it', () => {
    renderList();
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));

    const last = mockReplace.mock.calls.at(-1)?.[0] as string;
    expect(last).toMatch(/^\/transactions\?range=custom&from=\d{4}-\d{2}-01&to=\d{4}-\d{2}-\d{2}$/);
  });
});

describe('MobileTransactions month list', () => {
  it('shows the month 40 rows at a time, without asking the server again', () => {
    renderList();
    expect(shown()).toBe(40);

    for (let i = 0; i < 7; i++) fireEvent.click(screen.getByRole('button', { name: 'Load more' }));

    expect(shown()).toBe(TOTAL);
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    // Only the month query runs; the search query stays switched off.
    const listCalls = mockUseTransactions.mock.calls.map(([o]) => o).filter((o) => !o?.dateRange);
    expect(listCalls.every((o) => o?.enabled === false)).toBe(true);
  });

  it('narrows to a category from the "where it went" card, on the phone', () => {
    renderList();

    fireEvent.click(sides().spending.getByRole('button', { name: /Housing/, pressed: false }));

    // Housing rows are the odd ones; the type filter follows to expenses.
    expect(screen.getByRole('button', { name: 'Expense', pressed: true })).toBeInTheDocument();
    // One chip for each of the group's categories: rent and utilities.
    expect(screen.getAllByRole('button', { name: 'Stop filtering by {{category}}' })).toHaveLength(2);
    const rowsShown = screen.getAllByText(/^row \d+$/).map((el) => Number(el.textContent!.split(' ')[1]));
    expect(rowsShown.length).toBeGreaterThan(0);
    expect(rowsShown.every((i) => i % 2 === 1 && i % 3 !== 0)).toBe(true);
  });

  it('lists every large group, says what is in it, and filters to all of it', () => {
    const row = (id: string, category: string, amount: number) => ({ ...rows[1], id, description: `${category} bill`, category, amount });
    mockMonthRows = [
      row('a', 'Housing', 1000), row('b', 'Utilities', 200), row('c', 'Dining', 900), row('d', 'Insurance', 800),
      row('e', 'Investment Purchase', 700), row('f', 'Shopping', 600), row('g', 'Travel', 100), row('h', 'Healthcare', 50),
      row('i', 'Loan Payment', 400), row('j', 'Transportation', 30), row('k', 'Entertainment', 20),
    ];
    renderList();

    const { spending } = sides();
    expect(spending.getAllByRole('button').map((b) => b.textContent)).toEqual([
      expect.stringMatching(/Housing.*1,200.*Housing NT\$1,000 · Utilities NT\$200/),
      expect.stringMatching(/Food.*900/),
      expect.stringMatching(/Others.*850.*Insurance NT\$800 · Healthcare NT\$50/),
      expect.stringMatching(/Investment.*700/),
      expect.stringMatching(/Shopping.*600/),
      expect.stringMatching(/Loan.*400/),
      expect.stringMatching(/Travel.*100/),
      expect.stringMatching(/Transport.*30/),
      expect.stringMatching(/Fun.*20/),
    ]);

    fireEvent.click(spending.getByRole('button', { name: /Housing/, pressed: false }));
    expect(screen.getByText('Housing bill')).toBeInTheDocument();
    expect(screen.getByText('Utilities bill')).toBeInTheDocument();
    expect(screen.queryByText('Dining bill')).not.toBeInTheDocument();

    fireEvent.click(spending.getByRole('button', { name: /Housing/, pressed: true }));
    expect(screen.getByText('Dining bill')).toBeInTheDocument();
  });

  it('shows income by source one swipe on, and filters the list to a source', () => {
    const row = (id: string, category: string, amount: number, type = 'income') => ({ ...rows[1], id, description: `${category} ${id}`, category, amount, type });
    mockMonthRows = [
      row('a', 'Salary', 5000), row('b', 'Bonus', 1000), row('c', 'Investment Returns', 300), row('d', 'Gift', 50),
      row('e', 'Gift', 70, 'expense'),
    ];
    renderList();

    const { card, income, scroller } = sides();
    expect(within(card).getByRole('button', { name: 'Income', pressed: false })).toBeInTheDocument();
    Object.defineProperty(scroller, 'clientWidth', { value: 300 });
    fireEvent.scroll(scroller, { target: { scrollLeft: 300 } });
    expect(within(card).getByRole('button', { name: 'Income', pressed: true })).toBeInTheDocument();
    expect(within(card).getByText('Where it came from')).toBeInTheDocument();
    expect(income.getAllByRole('button').map((b) => b.textContent)).toEqual([
      expect.stringMatching(/Work.*6,000.*Salary NT\$5,000 · Bonus NT\$1,000/),
      expect.stringMatching(/Investment income.*300/),
      expect.stringMatching(/Other income.*50/),
    ]);

    fireEvent.click(income.getByRole('button', { name: /Other income/, pressed: false }));
    expect(screen.getByText('Gift d')).toBeInTheDocument();
    expect(screen.queryByText('Gift e')).not.toBeInTheDocument();
    expect(sides().spending.getByRole('button', { name: /Fun/, pressed: false })).toBeInTheDocument();

    fireEvent.click(income.getByRole('button', { name: /Work/, pressed: false }));
    expect(screen.getByText('Salary a')).toBeInTheDocument();
    expect(screen.getByText('Bonus b')).toBeInTheDocument();
    // One chip for the source, and it clears the whole of it.
    fireEvent.click(screen.getByRole('button', { name: 'Stop filtering by {{category}}' }));
    expect(screen.getByText('Gift d')).toBeInTheDocument();
  });

  it('keeps an income source picked in another month', () => {
    const row = (id: string, category: string) => ({ ...rows[1], id, description: `${category} pay`, category, type: 'income' });
    mockMonthRows = [row('a', 'Salary')];
    renderList();
    fireEvent.click(sides().income.getByRole('button', { name: /Work/ }));

    mockMonthRows = [row('b', 'Bonus'), row('c', 'Gift')];
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(screen.getByText('Bonus pay')).toBeInTheDocument();
    expect(screen.queryByText('Gift pay')).not.toBeInTheDocument();
    expect(sides().income.getByRole('button', { name: /Work/, pressed: true })).toBeInTheDocument();
  });

  it('opens on spending again after an empty month', () => {
    const month = [{ ...rows[1], id: 'a' }, { ...rows[1], id: 'b', type: 'income' }];
    mockMonthRows = month;
    renderList();
    const { scroller } = sides();
    Object.defineProperty(scroller, 'clientWidth', { value: 300 });
    fireEvent.scroll(scroller, { target: { scrollLeft: 300 } });

    mockMonthRows = [];
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    mockMonthRows = month;
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(within(sides().card).getByRole('button', { name: 'Spending', pressed: true })).toBeInTheDocument();
  });

  it('drops the category when the list changes between spending and income', () => {
    const row = (id: string, category: string, type: string) => ({ ...rows[1], id, description: `${category} row`, category, type });
    mockMonthRows = [row('a', 'Housing', 'expense'), row('b', 'Gift', 'income'), row('c', 'Salary', 'income')];
    renderList();
    const types = within(screen.getByRole('group', { name: 'Type' }));

    fireEvent.click(sides().spending.getByRole('button', { name: /Housing/ }));
    fireEvent.click(types.getByRole('button', { name: 'Income' }));
    expect(screen.queryByRole('button', { name: 'Stop filtering by {{category}}' })).not.toBeInTheDocument();
    expect(screen.getByText('Salary row')).toBeInTheDocument();

    fireEvent.click(sides().income.getByRole('button', { name: /Work/ }));
    fireEvent.click(types.getByRole('button', { name: 'All' }));
    expect(screen.getByText('Housing row')).toBeInTheDocument();
    expect(sides().spending.queryByRole('button', { pressed: true })).not.toBeInTheDocument();
  });

  it('keeps money paid back on its own line, as /review does', () => {
    const row = (id: string, amount: number, passThrough: boolean) =>
      ({ ...rows[1], id, description: `other ${id}`, category: 'Others', amount, type: 'income', passThrough });
    mockMonthRows = [row('a', 300, false), row('b', 900, true)];
    renderList();

    const { income } = sides();
    expect(income.getByRole('button', { name: /Paid back to you.*900/ })).toBeDisabled();
    fireEvent.click(income.getByRole('button', { name: /Other income.*300/ }));
    expect(screen.getByText('other a')).toBeInTheDocument();
    expect(screen.queryByText('other b')).not.toBeInTheDocument();
  });

  it('groups older names too, and names the only category behind a group', () => {
    const row = (id: string, category: string, amount: number) => ({ ...rows[1], id, description: `${category} bill`, category, amount });
    mockMonthRows = [row('a', '房租', 1000), row('b', 'Utilities', 200), row('c', 'Gift', 500), row('d', 'Dining', 50)];
    renderList();

    const housing = screen.getByRole('button', { name: /Housing/ });
    expect(housing).toHaveTextContent('1,200');
    expect(screen.getByRole('button', { name: /Fun/ })).toHaveTextContent('Gift NT$500');
    expect(screen.getByRole('button', { name: /Food/ })).not.toHaveTextContent('Dining');

    fireEvent.click(housing);
    expect(screen.getByText('房租 bill')).toBeInTheDocument();
    expect(screen.getByText('Utilities bill')).toBeInTheDocument();
  });

  it('keeps a picked group in another month: older names listed, the line still marked', () => {
    const row = (id: string, category: string) => ({ ...rows[1], id, description: `${category} bill`, category });
    mockMonthRows = [row('a', 'Utilities'), row('c', 'Dining')];
    renderList();
    fireEvent.click(screen.getByRole('button', { name: /Housing/, pressed: false }));

    mockMonthRows = [row('b', '房租'), row('d', 'Dining')];
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));

    expect(screen.getByRole('button', { name: /Housing/, pressed: true })).toBeInTheDocument();
    expect(screen.getByText('房租 bill')).toBeInTheDocument();
    expect(screen.queryByText('Dining bill')).not.toBeInTheDocument();
  });

  it('does not mark a spending group while the list shows income', () => {
    mockParams = new URLSearchParams('range=custom&from=2026-11-01&to=2026-11-30&type=income&category=Gift');
    mockMonthRows = [{ ...rows[1], id: 'a', category: 'Gift' }, { ...rows[1], id: 'b', category: 'Gift', type: 'income' }];
    renderList();

    fireEvent.click(screen.getByRole('button', { name: /Fun/, pressed: false }));
    expect(screen.getByRole('button', { name: 'Expense', pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Fun/, pressed: true })).toBeInTheDocument();
  });

  it('marks the group of a single category linked from /review, and a tap clears it', () => {
    mockParams = new URLSearchParams('range=custom&from=2026-11-01&to=2026-11-30&type=expense&category=Housing');
    renderList();

    fireEvent.click(screen.getByRole('button', { name: /Housing/, pressed: true }));
    expect(screen.queryByRole('button', { name: 'Stop filtering by {{category}}' })).not.toBeInTheDocument();
  });

  it('asks for the whole month for the hero, not the default first page', () => {
    renderList();
    const hero = mockUseTransactions.mock.calls.map(([o]) => o).find((o) => o?.dateRange);
    expect(hero).toMatchObject({ fetchAll: true });
  });
});

describe('MobileTransactions search', () => {
  it('searches every month, paging past the 200 the backend allows', () => {
    mockMonthRows = [];
    renderList();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'row' } });
    expect(shown()).toBe(40);

    for (let i = 0; i < 6; i++) fireEvent.click(screen.getByRole('button', { name: 'Load more' }));

    expect(shown()).toBe(280);
    const searchCalls = mockUseTransactions.mock.calls.map(([o]) => o).filter((o) => o?.search === 'row');
    expect(searchCalls.every((o) => o?.enabled === true && o?.dateRange === undefined)).toBe(true);
    expect(searchCalls.some((o) => o?.fetchAll)).toBe(true);
    expect(searchCalls.every((o) => o?.limit === undefined || o.limit <= 200)).toBe(true);

    // Two more taps reach the end; then there is nothing left to offer.
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(shown()).toBe(TOTAL);
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });
});
