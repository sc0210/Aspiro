import type { CreateGoalData } from '@/hooks/useGoals';

/**
 * Life goals to start from, so a first goal needs no research. The amounts are
 * Taiwan starting points to adjust, not advice: a domestic car's 30% down
 * payment, a 20% down payment on a NT$15M home, a wedding net of gift money,
 * and a baby's first year with a confinement centre.
 */
export const LIFE_TEMPLATES = [
    { id: 'car', icon: '🚗', category: 'car_purchase', priority: 'medium', amount: 300_000, years: 2 },
    { id: 'house', icon: '🏠', category: 'house_down_payment', priority: 'high', amount: 3_000_000, years: 5 },
    { id: 'wedding', icon: '💍', category: 'other', priority: 'high', amount: 600_000, years: 2 },
    { id: 'baby', icon: '👶', category: 'savings', priority: 'high', amount: 300_000, years: 2 },
] as const;

export type LifeTemplateId = (typeof LIFE_TEMPLATES)[number]['id'];

/** The form defaults for a template, dated `years` after today, at the year's end. */
export function lifeTemplateDefaults(id: LifeTemplateId, title: string, today: Date = new Date()): Partial<CreateGoalData> {
    const tpl = LIFE_TEMPLATES.find((x) => x.id === id)!;
    return {
        title,
        category: tpl.category,
        priority: tpl.priority,
        target_amount: tpl.amount,
        currency: 'TWD',
        target_date: `${today.getFullYear() + tpl.years}-12-31`,
    };
}
