import type { TFunction } from 'i18next';
import { PICKER_GROUPS, groupOf } from '@/components/transactions/TransactionFormFields';
import { categoryLabel } from '@/lib/transactions/categoryLabel';

/** A budget on a whole group stores "group:<key>" as its category (backend budgets/models.py). */
const GROUP = 'group:';
const LOAN = 'Loan Payment';
export const OTHER_GROUP = `${GROUP}other`;

export interface BudgetGroup { value: string; icon: string; categories: string[] }

/** The expense picker's groups, with loan payments on their own: a fixed bill would swamp "other". */
export const BUDGET_GROUPS: BudgetGroup[] = PICKER_GROUPS.flatMap((g) => {
  const categories = [...new Set([g.category, ...g.options.map((o) => o.category)])].filter((c) => c !== LOAN);
  const group = { value: GROUP + g.key, icon: g.icon, categories };
  return g.key === 'other' ? [{ value: `${GROUP}loan`, icon: '💳', categories: [LOAN] }, group] : [group];
});

/** The group a budget's category is, or belongs to. What no other group has is "other". */
export function budgetGroupOf(category: string): string {
  if (category.startsWith(GROUP)) return category;
  return GROUP + (category === LOAN ? 'loan' : groupOf(category)?.key ?? 'other');
}

/** What is in the group that no limit on a category takes; none left once the group has its own. */
export function openCategories(group: BudgetGroup, limits: string[]): string[] {
  return limits.includes(group.value) ? [] : group.categories.filter((c) => !limits.includes(c));
}

/** Whether two limits would follow the same spending, which only one can. */
export function sameSpending(a: Followed, b: Followed): boolean {
  const key = ({ category, subcategory, tag }: Followed) => {
    if (tag) return `#${tag.trim().replace(/^#+/, '').trim().toLowerCase()}`;
    // A group's only category is the group itself.
    const group = category && BUDGET_GROUPS.find((g) => g.categories.length === 1 && g.categories[0] === category);
    return `${group && !subcategory ? group.value : category ?? ''}|${subcategory ?? ''}`;
  };
  return key(a) === key(b);
}
interface Followed { category: string | null; subcategory: string | null; tag: string | null }

/** The display name for what a budget follows: a group or a category. */
export function followsLabel(category: string | null, t: TFunction): string {
  return category?.startsWith(GROUP) ? t(`transactions:form.groups.${category.slice(GROUP.length)}`) : categoryLabel(category, t);
}
