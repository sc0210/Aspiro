import { demoYearReport } from '@/data/demoReview';
import {
    defaultReviewYear, extremes, groupShares, isWholeYear, marketGain, monthlyAverage, netWorthBridge, running, yearFigures, yearInsights, yearPace,
    yearReturn,
} from '@/lib/review';
import type { YearReport } from '@/services/reportsService';

const report = (over: Partial<YearReport> = {}): YearReport => ({
    year: 2026, elapsed: 4, finished: 3, firstMonth: 1, firstYear: 2025, large: [], invested: [0, 0, 0, 0],
    openingIncome: {}, openingSpending: 0, principal: [0, 0, 0, 0], loanPayments: [0, 0, 0, 0], entries: 0, days: 0,
    spending: { 'group:food': [10, 20, 30, 5], 'group:housing': [100, 100, 100, 100] },
    income: { Salary: [200, 200, 200, 0], Dividends: [0, 10, 0, 0], Gift: [0, 0, 9_000, 0] },
    ...over,
});

describe('a year of months', () => {
    it('keeps gifts and the like out of what was earned and kept', () => {
        expect(yearFigures(report())).toEqual({
            spending: [110, 120, 130, 105], earned: [200, 210, 200, 0], kept: [90, 90, 70, -105], other: [0, 0, 9_000, 0],
        });
    });

    it('averages finished months with records only', () => {
        const { spending } = yearFigures(report());
        expect(monthlyAverage(spending, report())).toBe(120);
        expect(monthlyAverage(spending, report({ firstMonth: 3 }))).toBe(130);
        expect(monthlyAverage([5], report({ elapsed: 1, finished: 0 }))).toBeNull();
    });

    it('reads the year against last year, or an even pace', () => {
        expect(yearPace([110, 120, 130, 105], report(), null)).toEqual(running(Array(12).fill(120)));
        expect(yearPace([0, 0, 130, 105], report({ firstMonth: 3 }), null)?.slice(0, 4)).toEqual([0, 0, 130, 260]);
        expect(yearPace([1], report(), Array(12).fill(2))?.[11]).toBe(24);
        expect(yearPace([5], report({ elapsed: 1, finished: 0 }), null)).toBeNull();
    });

    it('names the highest and lowest finished month', () => {
        expect(extremes([110, 120, 130, 105], report())).toEqual({ high: 2, low: 0 });
        expect(extremes([110], report({ finished: 1 }))).toBeNull();
    });

    it('compares only with a whole year', () => {
        expect(isWholeYear(report({ finished: 12 }))).toBe(true);
        expect(isWholeYear(report({ finished: 12, firstMonth: 10 }))).toBe(false);
        expect(isWholeYear(report())).toBe(false);
        expect(isWholeYear(null)).toBe(false);
    });

    it('opens on the year just ended in January', () => {
        expect(defaultReviewYear(new Date(2027, 0, 20))).toBe(2026);
        expect(defaultReviewYear(new Date(2027, 1, 1))).toBe(2027);
    });

    it('gives the demo a year that adds up from its months', () => {
        const demo = demoYearReport(2026, new Date(2026, 5, 15));
        expect([demo.elapsed, demo.finished, demo.firstYear, demo.firstMonth]).toEqual([6, 5, 2025, 1]);
        const { spending, earned } = yearFigures(demo);
        expect(spending[5]).toBe(26_200);
        expect(earned[5]).toBe(78_000);
    });
});

describe('why the year went as it did', () => {
    const whole = (over: Partial<YearReport> = {}) => report({
        elapsed: 12, finished: 12,
        spending: { 'group:food': Array(12).fill(10), 'group:loan': [...Array(6).fill(0), ...Array(6).fill(50)] },
        loanPayments: over.spending ? Array(12).fill(0) : [...Array(6).fill(0), ...Array(6).fill(50)],
        income: { Salary: Array(12).fill(100), Gift: [900, ...Array(11).fill(0)] },
        ...over,
    });

    it('splits the change so that the lines add up to it, from the close of 1 January', () => {
        const lines = netWorthBridge(whole({ openingIncome: { Gift: 900, Salary: 30 }, openingSpending: 4, principal: Array(12).fill(20) }), 2_000, 500);
        // What was dated 1 January is in the opening balance already: the gift, 30 of salary, 4 spent.
        expect(lines).toEqual([
            { key: 'kept', amount: 754 }, { key: 'market', amount: 500 }, { key: 'rest', amount: 746 },
        ]);
        expect(lines.reduce((sum, line) => sum + line.amount, 0)).toBe(2_000);
        expect(netWorthBridge(whole(), 2_000, null).map((line) => line.key)).toEqual(['kept', 'other', 'rest']);
    });

    it('counts as market gain only what the money put in does not explain', () => {
        const day = (date: string, value: number, cash_flow = 0) => ({ date, value, cash_flow });
        expect(marketGain([day('2025-12-31', 90), day('2026-01-01', 100, 7), day('2026-05-01', 160, 50), day('2026-12-31', 175), day('2027-01-01', 999)], 2026)).toBe(25);
        // First bought in May: it opens at nothing, and the buy is money put in.
        expect(marketGain([day('2026-05-01', 50, 50), day('2026-12-31', 60)], 2026)).toBe(10);
        expect(marketGain([], 2026)).toBeNull();
    });

    it('compounds the days of that year only', () => {
        const got = yearReturn([{ date: '2025-12-31', return: 1 }, { date: '2026-01-02', return: 0.1 }, { date: '2026-12-31', return: 0.1 }], 2026);
        expect([got?.from, got?.to]).toEqual(['2026-01-02', '2026-12-31']);
        expect(got?.percent).toBeCloseTo(21, 6);
        expect(yearReturn([], 2026)).toBeNull();
    });

    it('shares the spending out, and compares halves only for a whole year', () => {
        expect(groupShares(whole())[0]).toEqual({ group: 'group:loan', amount: 300, share: expect.closeTo(71.4, 1), drift: 50 });
        expect(groupShares(report())[0].drift).toBeNull();
    });

    it('names what stands out', () => {
        const kinds = (r: YearReport) => yearInsights(r, new Date(2027, 0, 5)).map((i) => i.kind);
        const large = [{ date: '2026-03-01', description: '', category: 'Shopping', amount: 60 }];
        expect(kinds(whole({ large, days: 200 }))).toEqual(['halves', 'loans', 'saved', 'large', 'habit']);
        expect(yearInsights(whole())[0]).toMatchObject({ first: 10, second: 60, tone: 'warn', movers: [{ group: 'group:loan' }] });
        const tight = yearInsights(whole({ spending: { 'group:food': Array(12).fill(90) } }));
        expect(tight).toEqual([{ kind: 'saveMore', tone: 'info', rate: 10, monthly: 10 }]);
        expect(kinds(whole({ spending: { 'group:food': Array(12).fill(120) } }))).toEqual(['overspent']);
        expect(kinds(whole({ spending: { 'group:food': [...Array(11).fill(80), 83] } }))).toEqual(['saved']); // 19.75% prints as 20%
        expect(kinds(report({ elapsed: 1, finished: 0 }))).toEqual([]);
        // Interest alone is a small share; the cash the payments take is not.
        const paid = { 'group:food': Array(12).fill(10), 'group:loan': Array(12).fill(5) };
        expect(kinds(whole({ spending: paid, loanPayments: Array(12).fill(45) }))).toContain('loans');
        expect(kinds(whole({ spending: paid, loanPayments: Array(12).fill(5) }))).not.toContain('loans');
        // Read years later, loans that were a burden then are not advice now.
        expect(yearInsights(whole(), new Date(2028, 5, 1)).map((i) => i.kind)).not.toContain('loans');
    });
});
