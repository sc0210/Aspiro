import type { BudgetLine, BudgetOverview } from '@/services/budgetService';

const line = (id: string, name: string, amount: number, spent: number, follows: Partial<BudgetLine>): BudgetLine =>
  ({ id, kind: 'month', name, amount, spent, category: null, subcategory: null, tag: null, is_priority: false, ...follows });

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
};
