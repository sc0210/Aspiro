/**
 * Period filtering for the /portfolio/trend series.
 *
 * The daily-performance series only has market days, so "the last 30 points"
 * is not "the last 30 days": weekends and holidays stretch it to ~6 weeks, and
 * a 1Y preset reached back ~17 months. The presets are calendar windows, so
 * they are cut by date — every comparison is on `YYYY-MM-DD` strings, which
 * sort the same as the dates they name.
 *
 * "Today" is the business day in Asia/Taipei (the backend's `business_today()`),
 * not the viewer's clock, so the window lines up with the series' last point.
 */

import { businessToday } from './businessDate';

export { businessToday };

export type TrendPreset = 7 | 30 | 90 | 365 | 'ytd' | '3y' | '5y' | 'max' | 'custom';

interface TrendCustomRange {
    startDate: Date | null;
    endDate: Date | null;
}

const pad = (n: number) => String(n).padStart(2, '0');

function parseDay(day: string): { y: number; m: number; d: number } {
    const [y, m, d] = day.split('-').map(Number);
    return { y, m, d };
}

function formatUtcDay(dt: Date): string {
    return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/** The day `n` calendar days before `day` (`YYYY-MM-DD` in, `YYYY-MM-DD` out). */
export function shiftDays(day: string, n: number): string {
    const { y, m, d } = parseDay(day);
    return formatUtcDay(new Date(Date.UTC(y, m - 1, d - n)));
}

/** The same calendar day `n` years earlier (Feb 29 rolls to Mar 1). */
export function shiftYears(day: string, n: number): string {
    const { y, m, d } = parseDay(day);
    return formatUtcDay(new Date(Date.UTC(y - n, m - 1, d)));
}

/**
 * First day (inclusive) a preset covers, or null when it has no lower bound
 * (`max`, and `custom`, which is bounded separately).
 */
export function presetStartDay(preset: TrendPreset, today: string): string | null {
    if (typeof preset === 'number') return shiftDays(today, preset);
    if (preset === 'ytd') return `${today.slice(0, 4)}-01-01`;
    if (preset === '3y') return shiftYears(today, 3);
    if (preset === '5y') return shiftYears(today, 5);
    return null;
}

/**
 * The DateRangePicker builds its dates from `new Date('YYYY-MM-DD')` (UTC
 * midnight) and displays them with `toISOString()`, so the UTC day is the day
 * the user picked.
 */
const pickerDay = (date: Date): string => date.toISOString().slice(0, 10);

export function filterTrendByPreset<T extends { date: string }>(
    data: T[],
    preset: TrendPreset,
    customRange: TrendCustomRange,
    today: string = businessToday(),
): T[] {
    if (!data || data.length === 0) return [];
    if (preset === 'max') return data;

    if (preset === 'custom') {
        const { startDate, endDate } = customRange;
        if (!startDate || !endDate) return data;
        const from = pickerDay(startDate);
        const to = pickerDay(endDate);
        return data.filter((p) => p.date.slice(0, 10) >= from && p.date.slice(0, 10) <= to);
    }

    const from = presetStartDay(preset, today);
    if (!from) return data;
    return data.filter((p) => p.date.slice(0, 10) >= from);
}

interface TrendReturnPoint {
    value: number;
    costBasis?: number;
    capitalAdded?: number;
    realizedGain?: number;
}

/**
 * New money put in after the first point: buys at what they cost, less what
 * sales brought in, so end − start − this is what the holdings earned. Negative
 * when more was sold than bought. A sale lowers the cost basis by what the
 * shares had cost; `realizedGain` is the rest of the proceeds.
 */
export function netNewMoney(points: TrendReturnPoint[]): number {
    const later = points.slice(1);
    if (!points.some((p) => p.costBasis != null && p.costBasis > 0)) {
        return later.reduce((sum, p) => sum + (Number(p.capitalAdded) || 0), 0);
    }
    const cost = (p: TrendReturnPoint) => Number(p.costBasis) || 0;
    const realized = later.reduce((sum, p) => sum + (Number(p.realizedGain) || 0), 0);
    return cost(points[points.length - 1]) - cost(points[0]) - realized;
}

/**
 * What the holdings earned between the first point and the last, new money left
 * out, and as a % of the start value plus half of that money (Simple Dietz).
 * Money taken out does not shrink the base: after a large sale it would near
 * zero and blow the % up. Null % without a base.
 */
export function periodReturn(points: TrendReturnPoint[]): { newMoney: number; gain: number; percent: number | null } {
    if (points.length === 0) return { newMoney: 0, gain: 0, percent: null };
    const start = Number(points[0].value) || 0;
    const newMoney = netNewMoney(points);
    const gain = (Number(points[points.length - 1].value) || 0) - start - newMoney;
    const base = start + Math.max(0, newMoney) / 2;
    return { newMoney, gain, percent: base > 1 ? (gain / base) * 100 : null };
}

/**
 * All-time return % (value vs cost basis) for the WHOLE series, independent of
 * the selected period.
 *
 * When the backend sends a cumulative `costBasis`, the latest point's value and
 * cost basis already are the all-time figure. When it doesn't (demo data), the
 * chart rebuilds cost basis from the first point's value plus later
 * `capitalAdded` — and fed only the period slice, that made "all-time" equal
 * the period return for any period without contributions. So this one is
 * always computed over the full series. Mirrors AssetTrendChart's cost-basis
 * fallback.
 */
export function allTimeReturnPercent(data: TrendReturnPoint[]): number | null {
    if (!Array.isArray(data) || data.length === 0) return null;
    const last = data[data.length - 1];
    const lastValue = Number(last.value) || 0;
    const hasBackendCostBasis = data.some((p) => p.costBasis != null && p.costBasis > 0);

    let cost: number;
    if (hasBackendCostBasis) {
        cost = Number(last.costBasis) || 0;
    } else {
        cost = 0;
        data.forEach((p, i) => {
            const added = Number(p.capitalAdded) || 0;
            if (i === 0) cost = added > 0 ? added : Number(p.value) || 0;
            else cost += added;
        });
    }
    if (!(cost > 0)) return null;
    return ((lastValue - cost) / cost) * 100;
}

/**
 * The period's biggest one-day gain and biggest one-day loss, read from each
 * point's `change` — the backend already takes that day's new buys out of it,
 * as the calendar cells show. The first point is skipped: its change is against
 * the day before the period, which the period's own gain does not count either.
 * A provisional point (today, priced from a live quote) is skipped until it closes.
 */
export function bestAndWorstDay<T extends { date: string; change: number; provisional?: boolean }>(
    points: T[],
): { best: T | null; worst: T | null } {
    let best: T | null = null;
    let worst: T | null = null;
    for (const p of points.slice(1)) {
        if (p.provisional) continue; // priced from a live quote: still moving
        const c = Number(p.change);
        if (!Number.isFinite(c)) continue;
        if (c > 0 && (best === null || c > Number(best.change))) best = p;
        if (c < 0 && (worst === null || c < Number(worst.change))) worst = p;
    }
    return { best, worst };
}

/**
 * Return % since the first point at each of them, compounded from the backend's
 * daily time-weighted returns (deposits taken out). Days between two plotted
 * ones, weekends included, count toward the later one. Those returns read stored
 * closes only, so a day still priced from a live quote, or newer than the last of
 * them, uses the point's own `change`, which also leaves out the day's buys.
 * Empty when there are no daily returns. Both inputs are in date order.
 */
export function returnSinceStart(
    daily: Array<{ date: string; return: number }>,
    points: Array<{ date: string; value: number; change: number; provisional?: boolean }>,
): Map<string, number> {
    const out = new Map<string, number>();
    if (daily.length === 0) return out;
    const lastDaily = daily[daily.length - 1].date;
    let growth = 1;
    let i = 0;
    points.forEach((p, n) => {
        let step = 1;
        while (i < daily.length && daily[i].date <= p.date) step *= 1 + Number(daily[i++].return);
        const prev = n > 0 ? Number(points[n - 1].value) : 0;
        if ((p.provisional || p.date > lastDaily) && prev > 0) step = 1 + Number(p.change) / prev;
        if (n > 0) growth *= step;
        out.set(p.date, (growth - 1) * 100);
    });
    return out;
}

/**
 * Days of benchmark history to ask for so it reaches back to `from`. The API counts
 * back from today, whatever day the period ends, and takes 7 to 1825. The extra two
 * weeks bring in the close before a period that starts in a market break, Lunar New
 * Year's included.
 */
export function benchmarkDaysFrom(from: string, today: string = businessToday()): number {
    const days = (Date.parse(today) - Date.parse(from)) / 86_400_000;
    return Math.min(1825, Math.max(7, days + 14));
}

/**
 * The benchmark's points within [start, end] as return % since its last close on or
 * before `start` (its first close in the period when there is none).
 */
export function rebaseBenchmark<T extends { date: string; close: number }>(
    points: T[], start: string, end: string,
): Array<T & { returnPct: number }> {
    const within = points.filter((p) => p.date >= start && p.date <= end);
    if (within.length === 0) return [];
    const base = (points.filter((p) => p.date <= start).pop() ?? within[0]).close;
    return within.map((p) => ({ ...p, returnPct: (p.close / base - 1) * 100 }));
}
