import type { BudgetLine, BudgetOverview } from '@/services/budgetService';

const line = (id: string, name: string, amount: number, spent: number, follows: Partial<BudgetLine>): BudgetLine =>
  ({
    id, kind: 'month', name, amount, spent, category: null, subcategory: null, tag: null, is_priority: false, from_savings: false,
    history: [0.9, 1.05, 0.8, 1, 1.1, 0.95].map((share) => (follows.category === 'Housing' ? spent : Math.round(spent * share))), ...follows,
  });

const today = new Date();
const PAST = [6, 5, 4, 3, 2, 1].map((n) => {
  const d = new Date(today.getFullYear(), today.getMonth() - n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
});
/** Rent on the 1st, the rest a little every day, up to `total` on the last. */
const running = (total: number, days: number) => Array.from({ length: days }, (_, i) => Math.round(25000 + ((total - 25000) * (i + 1)) / days));

/** A sample plan for the demo: demo mode is read-only here. */
export const demoBudget: BudgetOverview = {
  month: '', cash: 520000, income: 85000, income_id: null, typical_income: 85000, invest: 15000, invest_id: null, invested: 15000,
  lines: [
    line('demo-gym', '健身教練', 5000, 3750, { category: 'Healthcare', subcategory: 'Fitness', is_priority: true }),
    line('demo-rent', '房租', 25000, 25000, { category: 'Housing' }),
    line('demo-food', '飲食', 9000, 7800, { category: 'group:food' }),
    line('demo-shopping', '購物', 6000, 7200, { category: 'Shopping' }),
    line('demo-insurance', '保險', 24000, 18000, { kind: 'year', category: 'Insurance' }),
    line('demo-trip', '日本旅行', 60000, 22000, { kind: 'total', tag: '日本' }),
  ],
  other_spent: 8400, year_over: 0, typical_other: 9000, typical: { Dining: 9200, Shopping: 6800, Housing: 25000 }, typical_whole: {}, past_year: {}, past_year_whole: {},
  past_months: PAST,
  group_months: {
    'group:housing': [25000, 25000, 25000, 25000, 25000, 25000, 25000], 'group:food': [8200, 9400, 7600, 9000, 9800, 8600, 7800],
    'group:shopping': [5200, 6800, 7400, 3900, 6100, 8800, 7200], 'group:transport': [2100, 1900, 2400, 2000, 2200, 1800, 1700],
    'group:other': [6100, 9800, 5400, 7200, 12100, 6600, 10450],
  },
  daily: running(52150, today.getDate()), daily_usual: running(54000, new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate()),
};
