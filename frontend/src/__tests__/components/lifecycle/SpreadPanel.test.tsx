/** What each loan has really made comes first; the years ahead use the assumed return, never the past. */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { SpreadPanel } from '@/components/lifecycle/SpreadPanel';

jest.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({
    t: (_k: string, f: string, o?: Record<string, unknown>) =>
      (typeof f === 'string' ? f : _k).replace(/\{\{(\w+)\}\}/g, (_m, n) => String(o?.[n] ?? '')),
  }),
}));
jest.mock('@/contexts/PrivacyContext', () => ({ usePrivacy: () => ({ isValueVisible: true, maskValue: (v: string) => v }) }));

const base = {
  spread: { spreadPct: 4, investedBalance: 3_900_000, annualCarry: 156000 },
  debt: { blendedRatePct: 3, balance: 3_900_000 },
  interest: { paidToDate: 0, remaining: 0, remainingOnSchedule: 0 },
  expectedReturnPct: 7,
} as unknown as React.ComponentProps<typeof SpreadPanel>;

it('a loan that is losing says so, before the long-run case', () => {
  render(<SpreadPanel {...base} results={[
    { id: 'a', name: 'Loan', since: '2025-02', symbols: ['AAA', 'BBB'], invested: 1_000_000, gain: -10_000, cost: 30_000, net: -40_000 },
    { id: 'b', name: 'Loan', since: '2025-04', symbols: ['CCC'], invested: 2_000_000, gain: 20_000, cost: 50_000, net: -30_000 },
  ]} />);
  const rows = screen.getAllByRole('row').map((row) => row.textContent);
  expect(rows[1]).toMatch(/2025-02 · AAA · BBB.*−NT\$1.0萬−NT\$3.0萬−NT\$4.0萬/);
  expect(rows[3]).toMatch(/Total.*\+NT\$1.0萬−NT\$8.0萬−NT\$7.0萬/);
  expect(screen.getByText('In the years ahead')).toBeInTheDocument();
  // The table has the interest that was paid; the schedule's own figure would differ.
  expect(screen.queryByText('Interest paid so far')).not.toBeInTheDocument();
});

it('says when the loans could not be read', () => {
  render(<SpreadPanel {...base} resultsFailed />);
  expect(screen.getByRole('alert')).toHaveTextContent('Could not load');
});
