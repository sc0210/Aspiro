import { readFileSync } from 'fs';
import { join } from 'path';
import { BUDGET_GROUPS, budgetGroupOf, sameSpending } from '@/lib/budget/groups';

it('puts every category in the group the backend counts it in', () => {
  const source = readFileSync(join(__dirname, '../../../../../backend/app/modules/budgets/models.py'), 'utf8');
  const backend = [...source.matchAll(/"([a-z ]+)": GROUP \+ "(\w+)"/g)].map((m) => `${m[1]} ${m[2]}`).sort();
  const here = BUDGET_GROUPS.filter((g) => g.value !== 'group:other')
    .flatMap((g) => g.categories.map((c) => `${c.toLowerCase()} ${g.value.slice(6)}`)).sort();
  expect(backend.length).toBeGreaterThan(0);
  expect(here).toEqual(backend);
});

it('counts loans apart, and anything unknown as other', () => {
  expect(['Loan Payment', 'Insurance', 'Personal Care', 'group:food'].map(budgetGroupOf)).toEqual(['group:loan', 'group:other', 'group:other', 'group:food']);
});

it('knows when two limits follow the same spending, as the backend does', () => {
  const on = (category: string | null, subcategory: string | null = null, tag: string | null = null) => ({ category, subcategory, tag });
  expect(sameSpending(on('Shopping'), on('group:shopping'))).toBe(true);
  expect(sameSpending(on(null, null, 'Japan'), on('', null, ' #japan '))).toBe(true);
  expect(sameSpending(on('Dining'), on('group:food'))).toBe(false);
  expect(sameSpending(on('Healthcare'), on('Healthcare', 'Fitness'))).toBe(false);
});
