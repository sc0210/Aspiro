import { goalBehind, planGoals, planOrder, savingPace, monthSaved, type PlanInput } from '@/lib/goals/goalPlan';
import type { MonthlyTrend } from '@/services/reportsService';

const NOW = new Date(2026, 11, 13); // 13 Dec 2026, local time
const month = (key: string, ownIncome: number, livingExpenses: number): MonthlyTrend => ({
  month: key, income: ownIncome, expenses: livingExpenses, net: ownIncome - livingExpenses, amount: livingExpenses,
  ownIncome, livingExpenses,
});

describe('savingPace', () => {
  it('takes the median of the last six finished months, so one gift month does not set the pace', () => {
    const trends = [
      month('2026-06', 100_000, 70_000), // 30k
      month('2026-07', 100_000, 80_000), // 20k
      month('2026-08', 100_000, 75_000), // 25k
      month('2026-09', 1_100_000, 80_000), // a 1M gift
      month('2026-10', 100_000, 90_000), // 10k
      month('2026-11', 100_000, 85_000), // 15k
      month('2026-12', 3_100_000, 10_000), // running month: left out
    ];
    const pace = savingPace(trends, NOW);
    expect(pace.months).toBe(6);
    expect(pace.monthly).toBe(22_500); // median of 10,15,20,25,30,1020 (k)
    expect(pace.lastMonth).toBe(15_000);
    expect(pace.streak).toBe(6);
    expect(pace.bestRecent).toBe(false);
  });

  it('counts the streak back from the newest finished month and stops at a month in the red', () => {
    const pace = savingPace([
      month('2026-08', 50_000, 40_000),
      month('2026-09', 50_000, 60_000),
      month('2026-10', 50_000, 45_000),
      month('2026-11', 50_000, 20_000),
    ], NOW);
    expect(pace.streak).toBe(2);
    expect(pace.bestRecent).toBe(true); // November's 30k beats every month before it
  });

  it('a negative typical month stays negative, and an empty history has no pace', () => {
    expect(savingPace([month('2026-10', 100_000, 180_000), month('2026-11', 120_000, 185_000)], NOW).monthly).toBe(-72_500);
    expect(savingPace([], NOW)).toEqual({ monthly: null, months: 0, streak: 0, bestRecent: false, lastMonth: null });
    expect(savingPace([month('2026-12', 1, 0)], NOW).monthly).toBeNull();
  });

  it('a month with nothing recorded counts as saving nothing, for the pace and the streak', () => {
    const pace = savingPace([month('2026-07', 90_000, 50_000), month('2026-10', 90_000, 50_000), month('2026-11', 90_000, 50_000)], NOW);
    expect(pace.months).toBe(5); // July to November, August and September empty
    expect(pace.monthly).toBe(40_000);
    expect(savingPace([month('2026-07', 90_000, 50_000)], NOW).streak).toBe(0); // nothing since July
    expect(savingPace([month('2026-08', 90_000, 50_000), month('2026-11', 90_000, 50_000)], NOW).streak).toBe(1);
  });

  it('money put into holdings is not free for goals, but a sale is not saving either', () => {
    // 100k own income, 50k living, 40k into ETFs: 10k is left in cash.
    const buyer = { ...month('2026-11', 100_000, 50_000), expenses: 90_000 };
    expect(monthSaved(buyer)).toBe(10_000);
    // A 500k sale lands as income: the month still saved only its own 50k.
    const seller = { ...month('2026-11', 100_000, 50_000), income: 600_000 };
    expect(monthSaved(seller)).toBe(50_000);
  });

  it('spending paid from a goal does not make the month read as overspent', () => {
    // 60k own income, 80k living of which 40k was the trip paid from its goal.
    const trip = { ...month('2026-11', 60_000, 80_000), goalSpent: 40_000 };
    expect(monthSaved(trip)).toBe(20_000);
  });

  it('falls back to all income and spending when the report has no own-money split (demo)', () => {
    expect(monthSaved({ month: '2026-01', income: 80_000, expenses: 30_000, net: 50_000, amount: 30_000 })).toBe(50_000);
  });
});

const goal = (id: string, priority: PlanInput['priority'], remaining: number, targetDate?: string): PlanInput =>
  ({ id, title: id, priority, remaining, targetDate });

describe('planOrder', () => {
  it('orders by priority, then the nearest date with undated last, then the smallest gap', () => {
    const goals = [
      goal('low', 'low', 1, '2027-01-01'),
      goal('undated', 'high', 1),
      goal('later', 'high', 1, '2028-01-01'),
      goal('sooner', 'high', 1, '2027-06-01'),
      goal('mid-big', 'medium', 500),
      goal('mid-small', 'medium', 100),
    ];
    expect([...goals].sort(planOrder).map((g) => g.id)).toEqual(['sooner', 'later', 'undated', 'mid-small', 'mid-big', 'low']);
  });
});

describe('planGoals', () => {
  it('funds goals one after another, so each date includes everything ahead of it', () => {
    const plan = planGoals([
      goal('house', 'medium', 600_000, '2030-12-31'),
      goal('wedding', 'high', 300_000, '2027-12-31'),
    ], 50_000, NOW);
    expect(plan.goals.map((g) => [g.id, g.months, g.eta, g.status])).toEqual([
      ['wedding', 6, '2027-06', 'onTrack'],
      ['house', 18, '2028-06', 'onTrack'],
    ]);
  });

  it('says how many months late a goal lands, and what pace would make every date', () => {
    const plan = planGoals([goal('car', 'high', 240_000, '2027-06-13')], 20_000, NOW);
    expect(plan.goals[0].status).toBe('late');
    expect(plan.goals[0].lateMonths).toBe(6); // funded Dec 2027 against June 2027
    expect(plan.requiredMonthly).toBe(40_000); // 240k over the six months to June
  });

  it('saving exactly the required pace reaches every target month on time', () => {
    const goals = [goal('a', 'high', 100_000, '2027-05-31'), goal('b', 'medium', 70_000, '2027-09-30')];
    const { requiredMonthly } = planGoals(goals, 0, NOW);
    const plan = planGoals(goals, requiredMonthly!, NOW);
    expect(plan.goals.map((g) => [g.eta, g.status])).toEqual([['2027-05', 'onTrack'], ['2027-09', 'onTrack']]);
  });

  it('a pace so small the date is past a century waits instead of building an invalid date', () => {
    const plan = planGoals([goal('all', 'high', 4_200_000, '2030-12-31')], 1, NOW);
    expect(plan.goals[0]).toMatchObject({ status: 'stalled', eta: null });
  });

  it('with nothing left over, goals are stalled rather than given a date', () => {
    const plan = planGoals([goal('a', 'high', 100_000, '2027-12-31'), goal('b', 'low', 0)], -5_000, NOW);
    expect(plan.goals.map((g) => g.status)).toEqual(['done', 'stalled']); // finished goals lead
    expect(plan.goals[1].eta).toBeNull();
  });

  it('an overdue goal still needs its money, counted as due within a month', () => {
    const plan = planGoals([goal('late', 'high', 30_000, '2026-01-01')], 10_000, NOW);
    expect(plan.requiredMonthly).toBe(30_000);
    expect(plan.goals[0].lateMonths).toBe(14); // funded Mar 2027 against Jan 2026
  });

  it('undated goals get a date but no verdict, and add nothing to the required pace', () => {
    const plan = planGoals([goal('trip', 'medium', 50_000)], 25_000, NOW);
    expect(plan.goals[0]).toMatchObject({ status: 'noDate', eta: '2027-02', lateMonths: 0 });
    expect(plan.requiredMonthly).toBeNull();
  });
});

describe('goalBehind', () => {
  const now = new Date(2026, 11, 13).getTime();
  const goal = { targetAmount: 100_000, currentAmount: 10_000, targetDate: '2026-12-31' };

  it('follows the plan: a goal it reaches on time is not behind, however close the date', () => {
    expect(goalBehind(goal, 'onTrack', 30, now)).toBe(false);
    expect(goalBehind({ ...goal, targetDate: '2030-01-01' }, 'late', 30, now)).toBe(true);
    expect(goalBehind(goal, 'stalled', 30, now)).toBe(true);
    expect(goalBehind({ ...goal, targetDate: undefined }, 'stalled', 30, now)).toBe(false);
  });

  it('falls back to the date window outside the plan', () => {
    expect(goalBehind(goal, undefined, 30, now)).toBe(true);
    expect(goalBehind({ ...goal, targetDate: '2027-06-01' }, undefined, 30, now)).toBe(false);
    expect(goalBehind({ ...goal, targetDate: undefined }, undefined, 30, now)).toBe(true);
  });
});
