/**
 * A calendar year as running totals: how far the year has come, and whether each
 * month carried its share. The same reading as the budget page's month chart
 * (SpendingPace), a month at a time instead of a day.
 *
 * "Earned" is work and investment income. Gifts, family help, refunds and balance
 * corrections are the user's money too, but not something the year's effort made, and
 * one of them can be larger than the rest of the year: they are stated beside it.
 */

import type { YearReport } from '@/services/reportsService';
import { incomeSourceOf } from './incomeSources';

export type YearMetric = 'spending' | 'earned' | 'kept';
export const YEAR_METRICS: YearMetric[] = ['earned', 'spending', 'kept'];

/** One figure per month begun. */
export type YearFigures = Record<YearMetric | 'other', number[]>;

const isEarned = (category: string) => ['work', 'investment'].includes(incomeSourceOf(category));
const total = (values: number[]) => values.reduce((sum, v) => sum + v, 0);

export function yearFigures(report: YearReport): YearFigures {
    const byMonth = (lists: number[][]) =>
        Array.from({ length: report.elapsed }, (_, i) => total(lists.map((list) => list[i] ?? 0)));
    const income = (earned: boolean) => byMonth(
        Object.entries(report.income)
            .filter(([category]) => isEarned(category) === earned)
            .map(([, months]) => months));
    const spending = byMonth(Object.values(report.spending));
    const earned = income(true);
    return { spending, earned, kept: earned.map((v, i) => v - spending[i]), other: income(false) };
}

export function running(values: number[]): number[] {
    let sum = 0;
    return values.map((v) => (sum += v));
}

/** The mean of the finished months that have records; null before the first one ends. */
export function monthlyAverage(values: number[], report: YearReport): number | null {
    const months = values.slice(report.firstMonth - 1, report.finished);
    return months.length > 0 ? total(months) / months.length : null;
}

/** A finished year with records from January on: only such a one is a fair line to compare with. */
export function isWholeYear(report: YearReport | null | undefined): report is YearReport {
    return !!report && report.finished === 12 && report.firstMonth === 1 && Object.keys(report.spending).length > 0;
}

/** Twelve running totals to read the year against: last year's, or an even pace at this year's average. */
export function yearPace(values: number[], report: YearReport, lastYear: number[] | null): number[] | null {
    if (lastYear) return running(lastYear);
    const average = monthlyAverage(values, report);
    if (average === null) return null;
    return Array.from({ length: 12 }, (_, i) => Math.max(0, i + 2 - report.firstMonth) * average);
}

/** The months (0-11) with the highest and lowest figure among the finished ones; null with fewer than two. */
export function extremes(values: number[], report: YearReport): { high: number; low: number } | null {
    let found: { high: number; low: number } | null = null;
    if (report.finished - report.firstMonth < 1) return null;
    for (let i = report.firstMonth - 1; i < report.finished; i++) {
        found = found
            ? { high: values[i] > values[found.high] ? i : found.high, low: values[i] < values[found.low] ? i : found.low }
            : { high: i, low: i };
    }
    return found;
}

/** In January the year just ended is the one there is something to say about. */
export function defaultReviewYear(today: Date = new Date()): number {
    return today.getMonth() === 0 ? today.getFullYear() - 1 : today.getFullYear();
}

interface DailyValue { date: string; value: number; cash_flow: number }

/** What the holdings gained over the year beyond the money put in, after the close of 1 January. Null without a series. */
export function marketGain(daily: DailyValue[], year: number): number | null {
    const days = daily.filter((d) => d.date >= `${year}-01-01` && d.date <= `${year}-12-31`);
    if (days.length < 2) return null;
    // Holdings first bought during the year open at nothing.
    const opening = days[0].date === `${year}-01-01` ? days[0].value : 0;
    const added = total(days.filter((d) => d.date > `${year}-01-01`).map((d) => d.cash_flow));
    return days[days.length - 1].value - opening - added;
}

export type BridgeKey = 'kept' | 'other' | 'principal' | 'market' | 'rest';

/**
 * Why net worth changed: what was kept from earnings, other income, loan principal
 * paid off (spending on the way out, but it is owed no longer) and market moves.
 * `rest` is what those leave over: money held for others, holdings without a market
 * price, unlinked sales. Without a market figure it holds that too. The change is
 * read from the close of 1 January, so that day's own rows are left out of the lines.
 */
export function netWorthBridge(report: YearReport, change: number, market: number | null): { key: BridgeKey; amount: number }[] {
    const figures = yearFigures(report);
    const opening = (earned: boolean) => total(
        Object.entries(report.openingIncome).filter(([category]) => isEarned(category) === earned).map(([, amount]) => amount));
    const kept = total(figures.kept) - opening(true) + report.openingSpending;
    const other = total(figures.other) - opening(false);
    const rest = change - kept - other - report.principal - (market ?? 0);
    return [
        { key: 'kept' as const, amount: kept }, { key: 'other' as const, amount: other },
        { key: 'principal' as const, amount: report.principal },
        ...(market === null ? [] : [{ key: 'market' as const, amount: market }]), { key: 'rest' as const, amount: rest },
    ].filter((line) => line.key === 'kept' || Math.abs(line.amount) >= 1);
}

/** The year's time-weighted return in percent, over the days something was held. */
export function yearReturn(daily: { date: string; return: number }[], year: number): { percent: number; from: string; to: string } | null {
    const days = daily.filter((d) => d.date >= `${year}-01-01` && d.date <= `${year}-12-31`);
    if (days.length === 0) return null;
    return { percent: (days.reduce((growth, d) => growth * (1 + Number(d.return)), 1) - 1) * 100, from: days[0].date, to: days[days.length - 1].date };
}

export interface GroupShare {
    group: string;
    amount: number;
    /** Percent of the year's spending. */
    share: number;
    /** Second half's monthly average less the first's; null unless the whole year was recorded. */
    drift: number | null;
}

/** Where the year's spending went, the largest group first. */
export function groupShares(report: YearReport): GroupShare[] {
    const all = total(Object.values(report.spending).flat());
    if (all <= 0) return [];
    return Object.entries(report.spending)
        .map(([group, months]) => ({
            group, amount: total(months), share: (total(months) / all) * 100,
            drift: isWholeYear(report) ? (total(months.slice(6)) - total(months.slice(0, 6))) / 6 : null,
        }))
        .filter((row) => row.amount > 0)
        .sort((a, b) => b.amount - a.amount);
}

/** Savings rate to aim at, and the share of earnings loans may take: the month view's rule and the lender's. */
const TARGET_RATE = 20;
const LOAN_SHARE = 1 / 3;

export type YearInsight =
    | { kind: 'halves'; tone: 'warn' | 'good'; first: number; second: number; movers: GroupShare[] }
    | { kind: 'loans'; tone: 'warn'; share: number }
    | { kind: 'saveMore'; tone: 'info'; rate: number; monthly: number }
    | { kind: 'saved'; tone: 'good'; rate: number }
    | { kind: 'overspent'; tone: 'warn'; amount: number }
    | { kind: 'large'; tone: 'info'; amount: number; share: number; monthly: number }
    | { kind: 'habit'; tone: 'good'; entries: number; days: number };

/** What stands out, and what to work on next: arithmetic on figures the page shows, nothing guessed. */
export function yearInsights(report: YearReport, today: Date = new Date()): YearInsight[] {
    const out: YearInsight[] = [];
    const { spending, earned, kept } = yearFigures(report);
    const from = report.firstMonth - 1;
    const months = report.finished - from;
    if (months < 1) return out;

    if (isWholeYear(report)) {
        const [first, second] = [total(spending.slice(0, 6)) / 6, total(spending.slice(6)) / 6];
        const up = second > first;
        if (first > 0 && (second > first * 1.25 || second < first * 0.8)) {
            const movers = groupShares(report).filter((g) => (g.drift ?? 0) > 0 === up && g.drift !== 0)
                .sort((a, b) => Math.abs(b.drift ?? 0) - Math.abs(a.drift ?? 0)).slice(0, 2);
            out.push({ kind: 'halves', tone: up ? 'warn' : 'good', first, second, movers });
        }
    }
    // The last three finished months: what loans take now, so not for a year long past.
    const current = report.year >= defaultReviewYear(today);
    const recent = [report.finished - 3, report.finished] as const;
    const recentEarned = total(earned.slice(...recent));
    const loans = total((report.spending['group:loan'] ?? []).slice(...recent));
    if (current && months >= 3 && recentEarned > 0 && loans / recentEarned > LOAN_SHARE) {
        out.push({ kind: 'loans', tone: 'warn', share: (loans / recentEarned) * 100 });
    }
    const [earnedAll, keptAll] = [total(earned.slice(from, report.finished)), total(kept.slice(from, report.finished))];
    if (earnedAll > 0) {
        const rate = (keptAll / earnedAll) * 100;
        if (keptAll < 0) out.push({ kind: 'overspent', tone: 'warn', amount: -keptAll });
        // Rounded, as the sentence prints it: "20%, a little more makes it 20%" says nothing.
        else if (Math.round(rate) < TARGET_RATE) out.push({ kind: 'saveMore', tone: 'info', rate, monthly: ((TARGET_RATE / 100) * earnedAll - keptAll) / months });
        else out.push({ kind: 'saved', tone: 'good', rate });
    }
    const large = total(report.large.map((row) => row.amount));
    const share = (large / Math.max(1, total(spending))) * 100;
    if (share >= 10) out.push({ kind: 'large', tone: 'info', amount: large, share, monthly: large / 12 });
    if (report.days >= 30) out.push({ kind: 'habit', tone: 'good', entries: report.entries, days: report.days });
    return out;
}
