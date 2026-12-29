import { lineState, readPlan } from '@/lib/budget/plan';
import type { BudgetLine, BudgetOverview } from '@/services/budgetService';

const line = (name: string, amount: number, spent: number, extra: Partial<BudgetLine> = {}): BudgetLine =>
  ({ id: name, kind: 'month', name, amount, spent, category: 'Dining', subcategory: null, tag: null, is_priority: false, history: [], ...extra });
const overview = (extra: Partial<BudgetOverview> = {}): BudgetOverview => ({
  month: '2026-12', cash: 1_000_000, income: 100_000, income_id: null, typical_income: 80_000, invest: null, invest_id: null, invested: 0,
  lines: [], other_spent: 0, year_over: 0, typical_other: 0, typical: {}, typical_whole: {}, past_year: {}, past_year_whole: {},
  past_months: [], group_months: {}, daily: [], daily_usual: [], ...extra,
});

it('sets each limit aside in full, and more once it is overspent', () => {
  const plan = readPlan(overview({ lines: [line('Food', 10_000, 4_000), line('Fun', 5_000, 7_000)], other_spent: 3_000 }));
  expect(plan.planned).toBe(17_000);
  expect(plan.left).toBe(80_000);
});

it('uses a usual month when no income was set', () => {
  expect(readPlan(overview({ income: null })).left).toBe(80_000);
});

it('keeps one-off plans and investing out of the month, but not out of the year', () => {
  const plan = readPlan(overview({
    income: 50_000, invest: 45_000, typical_other: 10_000,
    lines: [line('Food', 10_000, 0), line('Wedding', 400_000, 35_000, { kind: 'total', tag: 'wedding' })],
  }));
  expect(plan.left).toBe(40_000);
  expect(plan.monthly).toBe(-15_000);
  expect(plan.plansLeft).toBe(365_000);
  expect(plan.cashInAYear).toBe(1_000_000 - 180_000 - 365_000);
});

it('sets a twelfth of each yearly limit aside, and counts the whole of it in a year', () => {
  const plan = readPlan(overview({ income: 50_000, lines: [line('Food', 10_000, 0), line('Travel', 60_000, 48_000, { kind: 'year' })] }));
  expect([plan.planned, plan.setAside, plan.left]).toEqual([10_000, 5_000, 35_000]);
  expect(plan.cashInAYear).toBe(1_000_000 + 12 * 40_000 - 60_000);
  // What goes past the limit is paid this month, in full; a planned month is the limit again.
  const over = readPlan(overview({ year_over: 12_000, lines: [line('Travel', 60_000, 72_000, { kind: 'year' })] }));
  expect([over.setAside, over.left, over.monthly]).toEqual([5_000, 83_000, 95_000]);
});

it('an overspent one-off plan has nothing more to pay', () => {
  expect(readPlan(overview({ lines: [line('Trip', 100, 150, { kind: 'total', tag: 't' })] })).plansLeft).toBe(0);
});

it('suggests trimming only lines with room, never a priority or a fixed bill', () => {
  const lines = [
    line('Gym', 9_000, 0, { is_priority: true }), line('Rent', 90_000, 0, { category: 'Housing' }),
    line('Home', 80_000, 0, { category: 'group:housing' }),
    line('Fun', 3_000, 0), line('Food', 5_000, 0), line('Taxi', 2_000, 0), line('Clothes', 4_000, 4_500),
  ];
  expect(readPlan(overview({ lines })).trim.map((l) => l.name)).toEqual(['Food', 'Fun']);
  expect(readPlan(overview({ lines, income: 900_000 })).trim).toEqual([]);
});

it('warns from 80%, and calls it over only past the limit', () => {
  expect([79, 80, 100, 101].map((spent) => lineState({ amount: 100, spent }))).toEqual(['ok', 'near', 'near', 'over']);
});
