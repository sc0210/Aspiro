import { coerceCashPlanPrefs, planCash, typicalMonth, type PlannedItem } from '@/lib/goals/cashPlan';
import type { MonthlyTrend } from '@/services/reportsService';

const item = (over: Partial<PlannedItem>): PlannedItem =>
  ({ id: 'x', name: 'x', amount: 0, kind: 'out', repeat: 'once', month: '2027-01', ...over });
const base = { cash: 1_000_000, income: 50_000, spending: 40_000, items: [], currentMonth: '2026-12' };
const at = (plan: ReturnType<typeof planCash>, month: string) => plan.points.find((p) => p.month === month)!;

describe('planCash', () => {
  it('runs 24 months ahead, taking the price in its month and the upkeep only after it', () => {
    const plan = planCash({ ...base, purchase: { amount: 300_000, month: '2027-03', monthlyCost: 5_000 } });
    expect(plan.points).toHaveLength(25);
    expect(at(plan, '2026-12')).toEqual({ month: '2026-12', without: 1_000_000, with: 1_000_000 });
    expect(at(plan, '2027-02').with).toBe(1_020_000);
    expect(at(plan, '2027-03')).toEqual({ month: '2027-03', without: 1_030_000, with: 730_000 });
    expect(at(plan, '2027-04').with).toBe(735_000);
    // Six months of 45,000; lowest is the month it is paid; 5,000 left a month pays 300,000 back in 60.
    expect(plan).toMatchObject({ reserve: 270_000, verdict: 'ok', dipsFrom: null, anyway: null, paybackMonths: 60 });
    expect(plan.lowest.month).toBe('2027-03');
  });

  it('counts a one-off once and a monthly plan from its first month on', () => {
    const plan = planCash({
      ...base,
      items: [
        item({ amount: 100_000, month: '2027-02' }),
        item({ amount: 10_000, kind: 'in', repeat: 'monthly', month: '2027-03' }),
        item({ amount: 999_999, month: '2026-11' }), // past: already in the balance
        item({ amount: 20_000, month: '2026-12' }), // still to come this month
      ],
      purchase: { amount: 1, month: '2027-06', monthlyCost: 0 },
    });
    expect(at(plan, '2026-12').without).toBe(980_000);
    expect(at(plan, '2027-01').without).toBe(990_000);
    expect(at(plan, '2027-02').without).toBe(900_000);
    expect(at(plan, '2027-03').without).toBe(920_000);
    expect(at(plan, '2027-04').without).toBe(940_000);
  });

  it('a purchase that eats the reserve says from when', () => {
    const plan = planCash({ ...base, purchase: { amount: 850_000, month: '2027-01', monthlyCost: 0 } });
    expect(plan).toMatchObject({ verdict: 'dips', dipsFrom: '2027-01', anyway: null });
  });

  it('running out is short, even when it happens long after the purchase', () => {
    const plan = planCash({ ...base, income: 0, purchase: { amount: 100_000, month: '2027-01', monthlyCost: 0 } });
    expect(plan).toMatchObject({ verdict: 'short', anyway: 'dips', paybackMonths: null });
    expect(plan.lowest).toEqual({ month: '2028-12', without: 40_000, with: -60_000 });
  });

  it('does not blame the purchase for a low point before it', () => {
    const plan = planCash({
      ...base, cash: 300_000,
      items: [item({ amount: 200_000, month: '2027-01' }), item({ amount: 900_000, kind: 'in', month: '2027-02' })],
      purchase: { amount: 100_000, month: '2027-03', monthlyCost: 0 },
    });
    expect(plan).toMatchObject({ verdict: 'ok', anyway: null });
  });

  it('says when cash runs out with or without the purchase', () => {
    const plan = planCash({ ...base, cash: 500_000, income: 0, purchase: { amount: 1_000, month: '2027-01', monthlyCost: 0 } });
    expect(plan).toMatchObject({ verdict: 'short', anyway: 'short' });
  });

  it('payback follows plans that start after the purchase', () => {
    const buy = { amount: 100_000, month: '2026-12', monthlyCost: 0 };
    const later = (amount: number) => planCash({ ...base, items: [item({ amount, repeat: 'monthly', month: '2027-03' })], purchase: buy }).paybackMonths;
    // 10,000 left in January and February, then 5,000 a month: 2 + 16 months.
    expect(later(5_000)).toBe(18);
    expect(later(10_000)).toBeNull();
  });
});

it('typicalMonth is the median of finished months, so a gift does not set it', () => {
  const month = (key: string, ownIncome: number, livingExpenses: number) =>
    ({ month: key, income: 0, expenses: 0, net: 0, amount: 0, ownIncome, livingExpenses }) as MonthlyTrend;
  const trends = [month('2026-12', 1, 1), month('2026-11', 3_000_000, 40_000), month('2026-10', 50_000, 90_000), month('2026-09', 52_000, 30_000)];
  expect(typicalMonth(trends, '2026-12')).toEqual({ income: 52_000, spending: 40_000 });
  // Paid from a goal: saved for already, not a monthly cost.
  expect(typicalMonth([{ ...month('2026-11', 50_000, 140_000), goalSpent: 100_000 }], '2026-12').spending).toBe(40_000);
  expect(typicalMonth(null, '2026-12')).toEqual({ income: 0, spending: 0 });
});

it('drops stored rows that would break the sums', () => {
  const good = item({ id: 'a', amount: 5 });
  expect(coerceCashPlanPrefs({
    items: [good, { ...good, amount: '5' }, { ...good, month: 'soon' }, { ...good, kind: 'maybe' }, null],
    income: -1, spending: 10,
  })).toEqual({ items: [good], income: undefined, spending: 10 });
  expect(coerceCashPlanPrefs(null)).toEqual({ items: [], income: undefined, spending: undefined });
});
