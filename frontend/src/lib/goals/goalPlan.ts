/**
 * The goal plan: when each goal is reached at the pace the user really saves.
 *
 * "Needs NT$X a month" per goal says nothing about whether that is possible.
 * This puts the goals against what a typical month actually leaves over, and
 * funds them one at a time, in priority order, so the first goal finishes
 * instead of every goal creeping along together.
 */
import type { MonthlyTrend } from '@/services/reportsService';

const MONTH_MS = 30.44 * 86_400_000;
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

/** What one month left over, on the user's own money when the report carries it. */
export function monthSaved(m: MonthlyTrend): number {
    return (m.ownIncome ?? m.income) - (m.livingExpenses ?? m.expenses);
}

function median(values: number[]): number {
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
    const finished = (trends ?? [])
        .filter((m) => m.month < current)
        .sort((a, b) => a.month.localeCompare(b.month))
        .slice(-12)
        .map(monthSaved);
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
    const ordered = [...inputs].sort(planOrder);
    let cumulative = 0;
    let requiredMonthly: number | null = null;
    const goals = ordered.map((g): PlannedGoal => {
        const remaining = Math.max(0, g.remaining);
        cumulative += remaining;
        const due = g.targetDate ? (new Date(g.targetDate).getTime() - now.getTime()) / MONTH_MS : null;
        if (due !== null && remaining > 0) {
            // A date already passed still needs the money: count it as due within the month.
            requiredMonthly = Math.max(requiredMonthly ?? 0, cumulative / Math.max(due, 1));
        }
        if (remaining === 0) {
            return { ...g, remaining, months: 0, eta: monthKey(now), lateMonths: 0, status: 'done' };
        }
        if (monthly <= 0) {
            return { ...g, remaining, months: null, eta: null, lateMonths: 0, status: 'stalled' };
        }
        const months = cumulative / monthly;
        const eta = new Date(now.getFullYear(), now.getMonth() + Math.ceil(months), 1);
        // Calendar months between the funded month and the target's month, as the card shows them.
        const target = g.targetDate ? new Date(g.targetDate) : null;
        const lateMonths = target === null ? 0 : Math.max(0,
            (eta.getFullYear() - target.getFullYear()) * 12 + eta.getMonth() - target.getMonth());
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
