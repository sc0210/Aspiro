import { demoYearReport } from '@/data/demoReview';
import { defaultReviewYear, extremes, isWholeYear, monthlyAverage, running, yearFigures, yearPace } from '@/lib/review';
import type { YearReport } from '@/services/reportsService';

const report = (over: Partial<YearReport> = {}): YearReport => ({
    year: 2026, elapsed: 4, finished: 3, firstMonth: 1, firstYear: 2025, large: [],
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
