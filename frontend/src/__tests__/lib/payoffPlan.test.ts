import { lumpSum, minimumsOnly, paymentsThrough, payoffPlan, planInputs, MAX_MONTHS, type PayoffLoan } from '@/lib/finance/payoffPlan';

const loan = (id: string, balance: number, annualRatePct: number, minimumPayment: number): PayoffLoan =>
  ({ id, name: id, balance, annualRatePct, minimumPayment });

describe('payoff plan', () => {
  it('an interest-free loan clears in balance / payment months', () => {
    const l = [loan('a', 12_000, 0, 1_000)];
    expect(minimumsOnly(l).months).toBe(12);
    expect(minimumsOnly(l).totalInterest).toBe(0);
    expect(payoffPlan(l, 'avalanche', 1_000).months).toBe(6);
  });

  it('series starts at today and ends at zero', () => {
    const r = payoffPlan([loan('a', 3_000, 0, 1_000)], 'snowball', 0);
    expect(r.series).toEqual([3_000, 2_000, 1_000, 0]);
  });

  it('rolls a cleared minimum into the next target (budget stays constant)', () => {
    // b clears in month 1; its 1,000 then goes to a, so a needs fewer months than alone.
    const loans = [loan('a', 10_000, 0, 1_000), loan('b', 1_000, 0, 1_000)];
    expect(minimumsOnly(loans).months).toBe(10);
    expect(payoffPlan(loans, 'snowball', 0).months).toBe(6);
  });

  it('avalanche targets the highest rate, snowball the smallest balance', () => {
    const loans = [loan('cheap-small', 5_000, 2, 200), loan('dear-big', 50_000, 15, 1_000)];
    const av = payoffPlan(loans, 'avalanche', 3_000);
    const sb = payoffPlan(loans, 'snowball', 3_000);
    expect(sb.payoffOrder[0].id).toBe('cheap-small');
    expect(av.totalInterest).toBeLessThan(sb.totalInterest);
  });

  it('a minimum below the monthly interest never pays off on its own', () => {
    // 12%/yr on 100k is 1,000/mo of interest; a 500 minimum loses ground.
    const l = [loan('a', 100_000, 12, 500)];
    const base = minimumsOnly(l);
    expect(base.months).toBeNull();
    expect(base.series).toHaveLength(MAX_MONTHS + 1);
    // An extra 1,500 turns it into a plan with a date.
    expect(payoffPlan(l, 'avalanche', 1_500).months).not.toBeNull();
  });

  it('extra money never makes the plan slower or dearer than minimums', () => {
    const loans = [loan('m', 1_200_000, 2.1, 22_000), loan('c', 45_000, 15, 5_000)];
    const base = minimumsOnly(loans);
    const plan = payoffPlan(loans, 'avalanche', 5_000);
    expect(plan.months!).toBeLessThan(base.months!);
    expect(plan.totalInterest).toBeLessThan(base.totalInterest);
  });
});

describe('planInputs', () => {
  const rec = (id: string, currency: string, balance: unknown, rate: unknown = '2.1', min: unknown = '1000') =>
    ({ id, name: id, currency, current_balance: balance as number, interest_rate: rate as number, minimum_payment: min as number });

  it('keeps the currency with the most debt and counts what it left out', () => {
    const r = planInputs([rec('a', 'TWD', '900000'), rec('b', 'USD', '5000'), rec('c', 'TWD', 100)]);
    expect(r.currency).toBe('TWD');
    expect(r.loans.map((l) => l.id)).toEqual(['a', 'c']);
    expect(r.excluded).toBe(1);
  });

  it('coerces decimal strings and turns junk into 0 rather than NaN', () => {
    const [l] = planInputs([rec('a', 'TWD', '1200.50', null, 'n/a')]).loans;
    expect(l).toMatchObject({ balance: 1200.5, annualRatePct: 0, minimumPayment: 0 });
  });
});

describe('lumpSum', () => {
    const loan = { id: 'a', name: 'Loan', balance: 1_000_000, annualRatePct: 6, minimumPayment: 20_000 };

    it('counts the payments due by the day, in short months too', () => {
        expect(paymentsThrough('2027-01-19', '2027-01-18', 19)).toBe(0);
        expect(paymentsThrough('2027-01-19', '2027-05-19', 19)).toBe(5);
        expect(paymentsThrough('2027-01-19', '2027-05-18', 19)).toBe(4);
        expect(paymentsThrough('2027-01-31', '2027-02-28', 31)).toBe(2);
        expect(paymentsThrough('2027-12-05', '2028-01-05', 5)).toBe(2);
    });

    it('a part payment lowers the payment, or ends the loan sooner for more interest saved', () => {
        const asIs = minimumsOnly([loan]);
        const r = lumpSum(loan, 6, 400_000);
        expect(r.balance).toBeCloseTo(asIs.series[6], 2);
        expect(r.payment).toBeCloseTo(20_000 * (1 - 400_000 / r.balance), 2);
        // The lowered payment still clears what is left in the same number of months.
        const lowered = minimumsOnly([{ ...loan, balance: r.balance - 400_000, minimumPayment: r.payment }]);
        expect(lowered.months).toBe(asIs.months! - 6);
        const interestLeft = minimumsOnly([{ ...loan, balance: r.balance }]).totalInterest;
        expect(r.saved!).toBeCloseTo(interestLeft - lowered.totalInterest, 0);
        expect(r.shorter!.months).toBeGreaterThan(20);
        expect(r.shorter!.saved).toBeGreaterThan(r.saved!);
    });

    it('clears the loan at most, and saves all the interest left', () => {
        const r = lumpSum(loan, 0, Infinity);
        expect(r.paid).toBe(1_000_000);
        expect([r.payment, r.saved]).toEqual([0, minimumsOnly([loan]).totalInterest]);
        // Repaid by then anyway: the lump sum is not what ended the payments.
        expect(lumpSum(loan, 600, 50_000)).toMatchObject({ balance: 0, paid: 0, payment: 20_000, saved: 0 });
        // Interest only: it can be cleared, but there is no end date to compare with.
        expect(lumpSum({ ...loan, minimumPayment: 5_000 }, 3, Infinity)).toMatchObject({ paid: 1_000_000, payment: 0, saved: null, shorter: null });
    });
});
