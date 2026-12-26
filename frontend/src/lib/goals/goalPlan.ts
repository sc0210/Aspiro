/**
 * The goal plan: when each goal is reached at the pace the user really saves.
 *
 * "Needs NT$X a month" per goal says nothing about whether that is possible.
 * This puts the goals against what a typical month actually leaves over, and
 * funds them one at a time, in priority order, so the first goal finishes
 * instead of every goal creeping along together.
 */
import type { Goal } from '@/hooks/useGoals';
import { goalProgressAmount } from '@/lib/goals/goalMoney';
import type { MonthlyTrend } from '@/services/reportsService';

const PRIORITY_RANK = { high: 0, medium: 1, low: 2 } as const;
/** How many finished months the typical month is taken from. */
export const PACE_MONTHS = 6;

export interface SavingPace {
    /** The median month: what a typical month leaves over. Null with no finished month yet. */
    monthly: number | null;
    /** Finished months the median was taken from. */
    months: number;
    /** Finished months in a row, newest first, that left money over. */
    streak: number;
    /** The last finished month left more over than any other of the last 12 (needs 3+ to compare). */
    bestRecent: boolean;
    /** What the last finished month left over. */
    lastMonth: number | null;
}

function monthKey(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * What one month left free for goals. Own income less living costs, but never
 * more than the cash the month actually kept (all income less all spending):
 * money put into holdings is not free for these goals, while a sale or a loan
 * coming in is not saving either. Without the own-money split (demo), the cash.
 */
export function monthSaved(m: MonthlyTrend): number {
    const cash = m.income - m.expenses;
    const saved = m.ownIncome === undefined || m.livingExpenses === undefined
        ? cash
        : Math.min(m.ownIncome - m.livingExpenses, cash);
    // Spending paid from a goal was saved in an earlier month: not this one's loss.
    return saved + (m.goalSpent ?? 0);
}

/** Calendar months from a's month to b's month. */
function monthsBetween(a: Date, b: Date): number {
    return (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth();
}

export function median(values: number[]): number {
    const s = [...values].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * The typical month over the last finished months. A median, not a mean: one
 * large gift, bonus or deposit month would otherwise set the pace for every
 * month after it. The running month is left out; it is still accumulating.
 */
export function savingPace(trends: MonthlyTrend[] | null | undefined, now: Date = new Date()): SavingPace {
    const current = monthKey(now);
    const byMonth = new Map((trends ?? []).filter((m) => m.month < current).map((m) => [m.month, monthSaved(m)]));
    const first = [...byMonth.keys()].sort()[0];
    // A month with nothing recorded saved nothing: it must not be skipped, or a
    // gap in logging would lift the pace and carry the streak across it.
    const finished: number[] = [];
    if (first) {
        const [y, m] = first.split('-').map(Number);
        for (let d = new Date(y, m - 1, 1); monthKey(d) < current; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
            finished.push(byMonth.get(monthKey(d)) ?? 0);
        }
    }
    finished.splice(0, Math.max(0, finished.length - 12));
    const recent = finished.slice(-PACE_MONTHS);
    let streak = 0;
    for (let i = finished.length - 1; i >= 0 && finished[i] > 0; i--) streak++;
    const lastMonth = finished.length ? finished[finished.length - 1] : null;
    return {
        monthly: recent.length ? median(recent) : null,
        months: recent.length,
        streak,
        bestRecent: finished.length >= 3 && lastMonth !== null && lastMonth > 0
            && finished.slice(0, -1).every((v) => v < lastMonth),
        lastMonth,
    };
}

export interface PlanInput {
    id: string;
    title: string;
    priority: 'high' | 'medium' | 'low';
    targetDate?: string | Date | null;
    /** What is still to save: target minus progress, never below zero. */
    remaining: number;
}

/** The plan's view of the goals: TWD only, as the monthly totals are TWD. */
export function planInputs(goals: Goal[]): PlanInput[] {
    // shortcut: TWD goals only; convert if non-TWD goals appear.
    return goals
        .filter((g) => !g.currency || g.currency === 'TWD')
        .map((g) => ({
            id: g.id, title: g.title, priority: g.priority, targetDate: g.targetDate,
            remaining: Math.max(0, Number(g.targetAmount) - goalProgressAmount(g)),
        }));
}

export type PlanStatus = 'done' | 'onTrack' | 'late' | 'noDate' | 'stalled';

export interface PlannedGoal extends PlanInput {
    /** Months from now until this goal is funded, or null when nothing is being saved. */
    months: number | null;
    /** The month it is funded, YYYY-MM, or null. */
    eta: string | null;
    /** Whole months past the target date; 0 when on time. */
    lateMonths: number;
    status: PlanStatus;
}

export interface GoalPlan {
    goals: PlannedGoal[];
    /** The monthly saving that funds every dated goal by its date in this order; null with no dated goal left. */
    requiredMonthly: number | null;
}

/** The funding order: priority first, then the nearest date, undated last, then the smallest gap. */
export function planOrder(a: PlanInput, b: PlanInput): number {
    const p = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    if (p) return p;
    const da = a.targetDate ? new Date(a.targetDate).getTime() : Infinity;
    const db = b.targetDate ? new Date(b.targetDate).getTime() : Infinity;
    if (da !== db) return da < db ? -1 : 1;
    return a.remaining - b.remaining;
}

/**
 * Fund the goals one after another at `monthly` a month. Each goal is reached
 * once everything ahead of it and itself is saved, so a goal's date depends
 * on the order: that is the point, the order is the plan.
 */
export function planGoals(inputs: PlanInput[], monthly: number, now: Date = new Date()): GoalPlan {
    // Finished goals lead the list; they take nothing from the pace.
    const ordered = [...inputs].sort((a, b) => Number(a.remaining > 0) - Number(b.remaining > 0) || planOrder(a, b));
    let cumulative = 0;
    let requiredMonthly: number | null = null;
    const goals = ordered.map((g): PlannedGoal => {
        const remaining = Math.max(0, g.remaining);
        cumulative += remaining;
        const target = g.targetDate ? new Date(g.targetDate) : null;
        if (target !== null && remaining > 0) {
            // Calendar months, as the funded month is counted, so saving exactly this
            // reaches the target's month. A date already passed counts as next month.
            requiredMonthly = Math.max(requiredMonthly ?? 0, cumulative / Math.max(monthsBetween(now, target), 1));
        }
        if (remaining === 0) {
            return { ...g, remaining, months: 0, eta: monthKey(now), lateMonths: 0, status: 'done' };
        }
        // Past a century the date is meaningless (and past year 275760 not a Date at all).
        if (monthly <= 0 || cumulative / monthly > 1200) {
            return { ...g, remaining, months: null, eta: null, lateMonths: 0, status: 'stalled' };
        }
        const months = cumulative / monthly;
        // The tolerance keeps a pace of exactly cumulative/k from rounding up to k+1.
        const eta = new Date(now.getFullYear(), now.getMonth() + Math.ceil(months - 1e-9), 1);
        const lateMonths = target === null ? 0 : Math.max(0, monthsBetween(target, eta));
        return {
            ...g,
            remaining,
            months,
            eta: monthKey(eta),
            lateMonths,
            status: target === null ? 'noDate' : lateMonths > 0 ? 'late' : 'onTrack',
        };
    });
    return { goals, requiredMonthly };
}

/**
 * Whether a goal card says "behind". With the plan's verdict it follows the
 * plan, so the card and the plan never disagree; without one (a non-TWD goal,
 * or the months not loaded) it falls back to the date window: under 70% within
 * the alert days, or under 35% with no date.
 */
export function goalBehind(
    goal: Pick<Goal, 'targetDate' | 'targetAmount' | 'currentAmount'> & Parameters<typeof goalProgressAmount>[0],
    verdict: PlanStatus | undefined, alertDays: number, now: number = Date.now(),
): boolean {
    if (verdict) return verdict === 'late' || (verdict === 'stalled' && !!goal.targetDate);
    const target = Number(goal.targetAmount);
    const pct = target > 0 ? (goalProgressAmount(goal) / target) * 100 : 0;
    if (!goal.targetDate) return pct < 35;
    return new Date(goal.targetDate).getTime() - now <= alertDays * 86_400_000 && pct < 70;
}
