import type { BudgetLine, BudgetOverview } from '@/services/budgetService';

export type LineState = 'ok' | 'near' | 'over';

/** near: 80% of the limit is gone. */
export function lineState(line: Pick<BudgetLine, 'amount' | 'spent'>): LineState {
  if (line.spent > line.amount) return 'over';
  return line.spent >= line.amount * 0.8 ? 'near' : 'ok';
}

/** Bills that cannot be trimmed this month, so they are never suggested; "other" holds insurance. */
const FIXED = new Set(['Housing', 'Loan Payment', 'Utilities', 'Insurance', 'group:housing', 'group:loan', 'group:other']);

export interface BudgetPlan {
  income: number;
  /** How far the income the user set is above what the last three months brought in; 0 within 5%, or before three are over. */
  incomeAbove: number;
  /** Set aside for the monthly lines paid from income: each one's limit, or what it used when that is more. */
  planned: number;
  /** A twelfth of the yearly limits, set aside each month so a yearly bill is no surprise. What goes past one counts in its month (year_over). */
  setAside: number;
  /** What is left of this month's income. Below 0, the month draws on savings. */
  left: number;
  /** With nothing left: lines with room to spend less, the largest first. Never a priority one. */
  trim: BudgetLine[];
  /** What a planned month adds to cash (below 0: takes from it), investing and lines paid from savings included. */
  monthly: number;
  /** Still to pay on the one-off plans. */
  plansLeft: number;
  /** Cash after twelve planned months and every one-off plan. */
  cashInAYear: number;
}

export function readPlan(o: BudgetOverview): BudgetPlan {
  const income = o.income ?? o.typical_income;
  const months = o.lines.filter((l) => l.kind === 'month');
  const fromIncome = months.filter((l) => !l.from_savings);
  const planned = fromIncome.reduce((sum, l) => sum + Math.max(l.amount, l.spent), 0);
  const years = o.lines.filter((l) => l.kind === 'year');
  const setAside = years.reduce((sum, l) => sum + l.amount, 0) / 12;
  const left = income - planned - setAside - o.year_over - o.other_spent;
  const room = (l: BudgetLine) => l.amount - l.spent;
  const monthly = income - months.reduce((sum, l) => sum + l.amount, 0) - setAside - o.typical_other - (o.invest ?? 0);
  const plansLeft = o.lines.filter((l) => l.kind === 'total').reduce((sum, l) => sum + Math.max(l.amount - l.spent, 0), 0);
  return {
    income, incomeAbove: o.past_months.length >= 3 && o.typical_income > 0 && income > o.typical_income * 1.05 ? income - o.typical_income : 0, planned, setAside, left, monthly, plansLeft,
    trim: left < 0
      ? fromIncome.filter((l) => !l.is_priority && room(l) > 0 && !FIXED.has(l.category ?? '')).sort((a, b) => room(b) - room(a)).slice(0, 2)
      : [],
    cashInAYear: o.cash + monthly * 12 - plansLeft,
  };
}
