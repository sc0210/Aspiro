/**
 * The allocation view opens on one slice per holding, as the backend sends it
 * (already in TWD), and still switches to the grouped views.
 */
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';

jest.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({
    // The fallback, interpolated, when there is one; otherwise the key.
    t: (key: string, fallback?: string, opts?: Record<string, string>) =>
      typeof fallback === 'string'
        ? fallback.replace(/\{\{(\w+)\}\}/g, (_, k) => opts?.[k] ?? '')
        : key,
    i18n: { language: 'en' },
  }),
}));
jest.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }));
jest.mock('recharts', () => {
  const Actual = jest.requireActual('recharts');
  return {
    ...Actual,
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
      <div style={{ width: 400, height: 400 }}>{children}</div>
    ),
  };
});

import { PortfolioAllocation } from '@/components/portfolio/PortfolioAllocation';

const allocation = {
  byType: [{ type: 'Etf', value: 4500, percentage: 100, color: '#3B82F6' }],
  bySector: [],
  byRegion: [],
  byHolding: [
    { symbol: 'VT', name: 'Vanguard Total World', value: 3000, percentage: 66.7, color: '#3B82F6' },
    { symbol: '0050', name: '元大台灣50', value: 1500, percentage: 33.3, color: '#10B981' },
  ],
};

describe('PortfolioAllocation', () => {
  it('opens on the per-holding view, largest first, with each name', () => {
    render(<PortfolioAllocation allocation={allocation} isValueVisible />);

    expect(screen.getByRole('button', { name: 'portfolio:allocationBy.holding' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByText(/% of portfolio$/).map((el) => el.textContent)).toEqual([
      '66.7% of portfolio',
      '33.3% of portfolio',
    ]);
    expect(screen.getByText('元大台灣50')).toBeInTheDocument();
  });

  it('switches to a grouped view', () => {
    render(<PortfolioAllocation allocation={allocation} isValueVisible />);

    fireEvent.click(screen.getByRole('button', { name: 'portfolio:allocationBy.type' }));

    expect(screen.getByText('Etf')).toBeInTheDocument();
    expect(screen.queryByText('元大台灣50')).not.toBeInTheDocument();
  });

  it('starts on type when the response has no per-holding slices', () => {
    const { byHolding: _omit, ...older } = allocation;
    render(<PortfolioAllocation allocation={older} isValueVisible />);

    expect(screen.getByRole('button', { name: 'portfolio:allocationBy.type' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Etf')).toBeInTheDocument();
  });
});
