import {
    allTimeReturnPercent,
    bestAndWorstDay,
    benchmarkDaysFrom,
    businessToday,
    filterTrendByPreset,
    netNewMoney,
    periodReturn,
    presetStartDay,
    rebaseBenchmark,
    returnSinceStart,
    shiftDays,
    shiftYears,
} from '@/lib/portfolio/trendRange';

/** Market days only (Mon–Fri) between two YYYY-MM-DD days, inclusive. */
function marketDays(from: string, to: string): { date: string; value: number }[] {
    const out: { date: string; value: number }[] = [];
    const [fy, fm, fd] = from.split('-').map(Number);
    const [ty, tm, td] = to.split('-').map(Number);
    const end = Date.UTC(ty, tm - 1, td);
    for (let t = Date.UTC(fy, fm - 1, fd); t <= end; t += 86400000) {
        const d = new Date(t);
        const dow = d.getUTCDay();
        if (dow === 0 || dow === 6) continue;
        out.push({ date: d.toISOString().slice(0, 10), value: 100 });
    }
    return out;
}

const TODAY = '2026-10-09'; // a Friday
const series = marketDays('2020-01-01', TODAY);
const noCustom = { startDate: null, endDate: null };

describe('businessToday', () => {
    it('is the Taipei calendar day, not the UTC one', () => {
        // 2026-10-08T17:30Z is 01:30 on the 9th in Taipei.
        expect(businessToday(new Date('2026-10-08T17:30:00Z'))).toBe('2026-10-09');
        // 2026-10-09T15:59Z is 23:59 on the 9th in Taipei.
        expect(businessToday(new Date('2026-10-09T15:59:00Z'))).toBe('2026-10-09');
        expect(businessToday(new Date('2026-10-09T16:00:00Z'))).toBe('2026-10-10');
    });
});

describe('date shifting', () => {
    it('shifts by calendar days across month and year ends', () => {
        expect(shiftDays('2026-10-09', 30)).toBe('2026-09-09');
        expect(shiftDays('2026-01-05', 7)).toBe('2025-12-29');
        expect(shiftDays('2024-03-01', 1)).toBe('2024-02-29');
    });

    it('shifts by years, rolling Feb 29 forward', () => {
        expect(shiftYears('2026-10-09', 3)).toBe('2023-10-09');
        expect(shiftYears('2028-02-29', 1)).toBe('2027-03-01');
    });

    it('starts YTD on Jan 1 of the business year', () => {
        expect(presetStartDay('ytd', TODAY)).toBe('2026-01-01');
        expect(presetStartDay('max', TODAY)).toBeNull();
    });
});

describe('filterTrendByPreset', () => {
    it('30D covers calendar days, not 30 market-day points', () => {
        const out = filterTrendByPreset(series, 30, noCustom, TODAY);
        expect(out[0].date).toBe('2026-09-09');
        expect(out[out.length - 1].date).toBe(TODAY);
        // 31 calendar days inclusive hold 23 market days — a slice(-30) reached
        // back to late August.
        expect(out.length).toBe(23);
    });

    it('7D and 90D start exactly N days back (or the next market day)', () => {
        expect(filterTrendByPreset(series, 7, noCustom, TODAY)[0].date).toBe('2026-10-02');
        // 2026-07-11 is a Saturday, so the first point is Monday the 13th.
        expect(filterTrendByPreset(series, 90, noCustom, TODAY)[0].date).toBe('2026-07-13');
    });

    it('1Y starts a year back, not ~17 months back', () => {
        const out = filterTrendByPreset(series, 365, noCustom, TODAY);
        expect(out[0].date).toBe('2025-10-09');
    });

    it('YTD, 3Y and 5Y cut by date', () => {
        expect(filterTrendByPreset(series, 'ytd', noCustom, TODAY)[0].date).toBe('2026-01-01');
        expect(filterTrendByPreset(series, '3y', noCustom, TODAY)[0].date).toBe('2023-10-09');
        // 2021-10-09 is a Saturday.
        expect(filterTrendByPreset(series, '5y', noCustom, TODAY)[0].date).toBe('2021-10-11');
    });

    it('MAX returns the whole series', () => {
        expect(filterTrendByPreset(series, 'max', noCustom, TODAY)).toBe(series);
    });

    it('custom keeps both picked days inclusive', () => {
        const out = filterTrendByPreset(
            series,
            'custom',
            { startDate: new Date('2026-09-01'), endDate: new Date('2026-09-04') },
            TODAY,
        );
        expect(out.map((p) => p.date)).toEqual(['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04']);
    });

    it('custom without both ends returns everything', () => {
        expect(
            filterTrendByPreset(series, 'custom', { startDate: new Date('2026-09-01'), endDate: null }, TODAY),
        ).toBe(series);
    });

    it('handles an empty series', () => {
        expect(filterTrendByPreset([], 30, noCustom, TODAY)).toEqual([]);
    });
});

describe('netNewMoney', () => {
    it('is the cost of what was bought after the first point', () => {
        expect(netNewMoney([{ value: 100, costBasis: 80 }, { value: 160, costBasis: 130 }])).toBe(50);
    });

    it('takes out what a sale brought in, so the sale is not a loss', () => {
        // 1,000 held at a cost of 800; 400 worth (cost 320) sold for 440.
        const points = [
            { value: 1000, costBasis: 800 },
            { value: 600, costBasis: 480, realizedGain: 120 },
        ];
        expect(netNewMoney(points)).toBe(-440);
        expect(points[1].value - points[0].value - netNewMoney(points)).toBe(40);
    });

    it('adds up the purchases when there is no cost basis', () => {
        expect(netNewMoney([{ value: 100, capitalAdded: 100 }, { value: 300, capitalAdded: 150 }])).toBe(150);
    });
});

describe('periodReturn', () => {
    it('leaves new money out of the gain and counts half of it in the base', () => {
        const r = periodReturn([{ value: 1000, costBasis: 800 }, { value: 1660, costBasis: 1300 }]);
        expect(r).toEqual({ newMoney: 500, gain: 160, percent: (160 / 1250) * 100 });
    });

    it('selling everything does not blow the return up', () => {
        const r = periodReturn([{ value: 1000, costBasis: 800 }, { value: 0, costBasis: 0, realizedGain: 300 }]);
        expect(r.gain).toBe(100);
        expect(r.percent).toBeCloseTo(10);
    });

    it('has no percentage without a starting value', () => {
        expect(periodReturn([]).percent).toBeNull();
        expect(periodReturn([{ value: 0 }, { value: 0 }]).percent).toBeNull();
    });
});

describe('allTimeReturnPercent', () => {
    it('uses the latest backend cost basis when present', () => {
        expect(
            allTimeReturnPercent([
                { value: 100, costBasis: 100 },
                { value: 150, costBasis: 120 },
            ]),
        ).toBeCloseTo(25);
    });

    it('without cost basis, measures from the full series start, not a period slice', () => {
        const full = [
            { value: 100 },
            { value: 200 },
            { value: 220 },
        ];
        // All-time: 100 → 220 = +120%. The last-two-point slice alone would read +10%.
        expect(allTimeReturnPercent(full)).toBeCloseTo(120);
    });

    it('adds contributions to the fallback cost basis', () => {
        expect(
            allTimeReturnPercent([
                { value: 100 },
                { value: 300, capitalAdded: 100 },
            ]),
        ).toBeCloseTo(50);
    });

    it('is null with no data or no cost', () => {
        expect(allTimeReturnPercent([])).toBeNull();
        expect(allTimeReturnPercent([{ value: 0 }])).toBeNull();
    });
});

describe('bestAndWorstDay', () => {
    const pt = (date: string, change: number) => ({ date, change });

    it('picks the biggest gain and the biggest loss, skipping the first point', () => {
        const { best, worst } = bestAndWorstDay([
            pt('2026-01-02', -9000), // vs the day before the period: not counted
            pt('2026-01-05', 1200),
            pt('2026-01-06', -300),
            pt('2026-01-07', 4500),
            pt('2026-01-08', -2100),
            pt('2026-01-09', 0),
        ]);
        expect(best).toEqual(pt('2026-01-07', 4500));
        expect(worst).toEqual(pt('2026-01-08', -2100));
    });

    it('skips a provisional point, whose price is still moving', () => {
        const { worst } = bestAndWorstDay([
            pt('2026-01-02', 0),
            pt('2026-01-05', -100),
            { date: '2026-01-06', change: -5000, provisional: true },
        ]);
        expect(worst).toEqual(pt('2026-01-05', -100));
    });

    it('returns null when no day went that way', () => {
        expect(bestAndWorstDay([pt('2026-01-02', 0), pt('2026-01-05', 50), pt('2026-01-06', 0)]))
            .toEqual({ best: pt('2026-01-05', 50), worst: null });
        expect(bestAndWorstDay([])).toEqual({ best: null, worst: null });
    });
});

describe('returnSinceStart', () => {
    const daily = [
        { date: '2026-01-01', return: 0.5 },
        { date: '2026-01-02', return: 0.5 },
        { date: '2026-01-03', return: 0.1 },
        { date: '2026-01-05', return: 0.1 },
        { date: '2026-01-06', return: -0.5 },
    ];

    const point = (date: string, value = 100, change = 0, provisional = false) => ({ date, value, change, provisional });

    it('starts at 0 and compounds, folding the weekend into Monday', () => {
        const got = returnSinceStart(daily, ['2026-01-02', '2026-01-05', '2026-01-06'].map((d) => point(d)));
        expect(got.get('2026-01-02')).toBe(0);
        expect(got.get('2026-01-05')).toBeCloseTo(21, 6);
        expect(got.get('2026-01-06')).toBeCloseTo(-39.5, 6);
    });

    it('takes a live-priced day, and one newer than the returns, from the point itself', () => {
        const got = returnSinceStart(daily, [
            point('2026-01-05'), point('2026-01-06', 102, 2, true), point('2026-01-07', 153, 51),
        ]);
        expect(got.get('2026-01-06')).toBeCloseTo(2, 6);
        expect(got.get('2026-01-07')).toBeCloseTo(53, 6);
    });

    it('has nothing to say without daily returns or points', () => {
        expect(returnSinceStart([], [point('2026-01-02')]).size).toBe(0);
        expect(returnSinceStart(daily, []).size).toBe(0);
    });
});

describe('benchmark window', () => {
    it('always asks for a length the API takes', () => {
        expect(benchmarkDaysFrom('2027-01-01', '2027-01-01')).toBe(14);
        expect(benchmarkDaysFrom('2015-01-01', '2027-01-01')).toBe(1825);
    });

    it('counts back from today, not from the end of a past period', () => {
        expect(benchmarkDaysFrom('2026-03-01', '2026-12-31')).toBe(319);
    });

    it('starts from the last close before a period that opens on a holiday', () => {
        const points = [{ date: '2026-12-31', close: 100 }, { date: '2027-01-04', close: 110 }, { date: '2027-01-05', close: 121 }];
        const got = rebaseBenchmark(points, '2027-01-01', '2027-01-04');
        expect(got.map((p) => p.date)).toEqual(['2027-01-04']);
        expect(got[0].returnPct).toBeCloseTo(10, 6);
        expect(rebaseBenchmark(points.slice(1), '2027-01-01', '2027-01-05')[0].returnPct).toBe(0);
        expect(rebaseBenchmark(points, '2027-02-01', '2027-02-02')).toEqual([]);
    });
});
