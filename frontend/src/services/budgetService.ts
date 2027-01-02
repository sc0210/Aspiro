import { apiClient } from '@/lib/api-client';

/**
 * income: what a month brings in. invest: what goes into investments a month, from savings.
 * month, year: a limit per month or per calendar year. total: one large plan (a wedding), followed by its tag.
 */
export type BudgetKind = 'income' | 'invest' | 'month' | 'year' | 'total';

export interface BudgetLine {
  id: string;
  kind: 'month' | 'year' | 'total';
  name: string;
  amount: number;
  category: string | null;
  subcategory: string | null;
  tag: string | null;
  /** Kept when money is short. */
  is_priority: boolean;
  /** A monthly limit paid from money set aside before, not from the month's income. */
  from_savings: boolean;
  /** This month's or this year's; for a total, everything so far. */
  spent: number;
  /** What the same line would have counted in each of past_months; not kept for a total. */
  history: number[];
}

/** This month against the plan, in TWD (backend budgets/service.py). */
export interface BudgetOverview {
  month: string;
  cash: number;
  /** The user's own figure, or null: typical_income stands in. */
  income: number | null;
  income_id: string | null;
  /** Median of the last three finished months. */
  typical_income: number;
  invest: number | null;
  invest_id: string | null;
  /** Put into holdings this month, less what sales brought back. */
  invested: number;
  lines: BudgetLine[];
  /** Living costs no line follows. */
  other_spent: number;
  /** This month's spending past a yearly limit. */
  year_over: number;
  typical_other: number;
  /** A usual month per category, and per group ("group:food"). */
  typical: Record<string, number>;
  /** The same per group, with what a limit on one of its categories takes. */
  typical_whole: Record<string, number>;
  /** The same two over the last 12 months, summed. */
  past_year: Record<string, number>;
  past_year_whole: Record<string, number>;
  /** The finished months a usual one is read from, oldest first ("2026-07"). */
  past_months: string[];
  /** Everything but one-off plans, per group: each of past_months, then this month. */
  group_months: Record<string, number[]>;
  /** What counts against the month, added up day by day: this month through today, and a usual month in full. */
  daily: number[];
  daily_usual: number[];
}

export interface BudgetWrite {
  kind: BudgetKind;
  name?: string;
  amount: number;
  category?: string | null;
  subcategory?: string | null;
  tag?: string | null;
  is_priority?: boolean;
  from_savings?: boolean;
}

export const budgetService = {
  async overview(): Promise<BudgetOverview> {
    const res = await apiClient.get<BudgetOverview>('/budgets/');
    if (!res.data) throw new Error('No budget in the response');
    return res.data;
  },
  save: (body: BudgetWrite, id?: string) => (id ? apiClient.put(`/budgets/${id}`, body) : apiClient.post('/budgets/', body)),
  remove: (id: string) => apiClient.delete(`/budgets/${id}`),
};
