/**
 * Can a large purchase be paid from cash, and what does it cost afterwards?
 *
 * Runs the cash on hand (Life + Emergency) forward month by month with the
 * typical month and the plans already known, once without the purchase and once
 * with it. Investments are never sold to make it fit: needing that is the answer.
 */
import type { MonthlyTrend } from '@/services/reportsService';
import { median, PACE_MONTHS } from '@/lib/goals/goalPlan';
import { shiftMonth } from '@/lib/review';

export const HORIZON_MONTHS = 24;
/** The reserve a purchase should leave alone, in months of spending. */
export const RESERVE_MONTHS = 6;

export interface PlannedItem {
    id: string;
    name: string;
    amount: number;
    kind: 'in' | 'out';
    repeat: 'once' | 'monthly';
    /** YYYY-MM: the month it happens, or the first one when monthly. */
    month: string;
}

export interface Purchase {
    amount: number;
    /** YYYY-MM. */
    month: string;
    /** What owning it adds to every month after. */
    monthlyCost: number;
}

export interface CashPoint {
    month: string;
    without: number;
    with: number;
}

export interface CashPlan {
    points: CashPoint[];
    /** Six months of spending, counting what the purchase adds. */
    reserve: number;
    /** The lowest month from the purchase on. */
    lowest: CashPoint;
    /** short: cash runs out. dips: it eats into the reserve. */
    verdict: 'ok' | 'dips' | 'short';
    /** The first month the purchase leaves less than the reserve, or null. */
    dipsFrom: string | null;
    /** What happens in that window without buying anything, when that is bad already. */
    anyway: 'dips' | 'short' | null;
    /** Months of what is left over to save the price back; null when nothing is left over. */
    paybackMonths: number | null;
}

/** The median finished month, as a gift or a one-off bill should not set every month after it. */
export function typicalMonth(trends: MonthlyTrend[] | null | undefined, currentMonth: string): { income: number; spending: number } {
    const recent = (trends ?? [])
        .filter((m) => m.month < currentMonth)
        .sort((a, b) => a.month.localeCompare(b.month))
        .slice(-PACE_MONTHS);
    if (recent.length === 0) return { income: 0, spending: 0 };
    return {
        income: Math.round(median(recent.map((m) => m.ownIncome ?? m.income))),
        // Spending paid from a goal is a one-off already saved for, not a monthly cost.
        spending: Math.round(median(recent.map((m) => (m.livingExpenses ?? m.expenses) - (m.goalSpent ?? 0)))),
    };
}

const signed = (i: PlannedItem) => (i.kind === 'in' ? i.amount : -i.amount);
const sum = (items: PlannedItem[]) => items.reduce((total, i) => total + signed(i), 0);

export function planCash({ cash, income, spending, items, purchase, currentMonth }: {
    cash: number;
    income: number;
    spending: number;
    items: PlannedItem[];
    purchase: Purchase;
    currentMonth: string;
}): CashPlan {
    const once = (month: string) => sum(items.filter((i) => i.repeat === 'once' && i.month === month));
    const monthly = (month: string) => sum(items.filter((i) => i.repeat === 'monthly' && i.month <= month));

    const points: CashPoint[] = [];
    let base = cash;
    let after = cash;
    for (let n = 0; n <= HORIZON_MONTHS; n++) {
        const month = shiftMonth(currentMonth, n);
        // This month's pay, spending and monthly plans are taken as already in today's
        // balance; only a one-off still to come this month moves it.
        const flow = once(month) + (n > 0 ? income - spending + monthly(month) : 0);
        base += flow;
        after += flow;
        if (month === purchase.month) after -= purchase.amount;
        if (month > purchase.month) after -= purchase.monthlyCost;
        points.push({ month, without: base, with: after });
    }

    const window = points.filter((p) => p.month >= purchase.month);
    const lowest = window.reduce((low, p) => (p.with < low.with ? p : low));
    const reserve = RESERVE_MONTHS * (spending + purchase.monthlyCost);
    const lowestWithout = Math.min(...window.map((p) => p.without));

    // Month by month, as a plan that starts later changes what is left over. Past 50 years is never.
    let paybackMonths: number | null = null;
    for (let n = 1, saved = 0; n <= 600 && paybackMonths === null; n++) {
        saved += income - spending + monthly(shiftMonth(purchase.month, n)) - purchase.monthlyCost;
        if (saved >= purchase.amount) paybackMonths = n;
    }
    return {
        points,
        reserve,
        lowest,
        verdict: lowest.with < 0 ? 'short' : lowest.with < reserve ? 'dips' : 'ok',
        dipsFrom: window.find((p) => p.with < reserve)?.month ?? null,
        anyway: lowestWithout < 0 ? 'short' : lowestWithout < RESERVE_MONTHS * spending ? 'dips' : null,
        paybackMonths,
    };
}

export interface CashPlanPrefs {
    items: PlannedItem[];
    /** Set when the user typed their own; otherwise the typical month is used. */
    income?: number;
    spending?: number;
}

const amountOf = (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;

/** Read back what this browser stored, dropping anything that would break the sums. */
export function coerceCashPlanPrefs(raw: unknown): CashPlanPrefs {
    const p = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const items = (Array.isArray(p.items) ? p.items : []).filter((i): i is PlannedItem =>
        !!i && typeof i === 'object'
        && typeof i.id === 'string' && typeof i.name === 'string' && amountOf(i.amount) !== undefined
        && (i.kind === 'in' || i.kind === 'out') && (i.repeat === 'once' || i.repeat === 'monthly')
        && typeof i.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(i.month));
    return { items, income: amountOf(p.income), spending: amountOf(p.spending) };
}
