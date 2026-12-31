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

const total = (values: number[]) => values.reduce((sum, v) => sum + v, 0);

export function yearFigures(report: YearReport): YearFigures {
    const byMonth = (lists: number[][]) =>
        Array.from({ length: report.elapsed }, (_, i) => total(lists.map((list) => list[i] ?? 0)));
    const income = (earned: boolean) => byMonth(
        Object.entries(report.income)
            .filter(([category]) => ['work', 'investment'].includes(incomeSourceOf(category)) === earned)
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
