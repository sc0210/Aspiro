/** The phone portfolio hero shows the time-weighted annual return, when the backend has one. */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MobilePortfolio, heroValueSize } from '@/components/portfolio/MobilePortfolio';

const mockRisk: { value: unknown } = { value: null };
const mockGetRisk = jest.fn(() => Promise.resolve(mockRisk.value));
jest.mock('@/services/portfolioService', () => ({
  portfolioService: { getRiskMetrics: () => mockGetRisk() },
}));
const mockToday = { gain: 10_000, pct: 0.14 };
const ONE_LOT = [{ id: 'h1', symbol: '0050', name: '0050', type: 'etf', quantity: 100, totalValue: 7_000_000, currency: 'TWD', gainLoss: 2_000_000, gainLossPercentage: 40 }];
const mockHoldings: { value: object[] } = { value: ONE_LOT };
jest.mock('@/hooks/usePortfolio', () => ({
  usePortfolio: () => ({
    isLoading: false,
    portfolio: { data: { totalValue: 7_000_000, totalGainLoss: 2_000_000, totalGainLossPercentage: 40, todayGainLoss: mockToday.gain, todayGainLossPercentage: mockToday.pct, holdings: mockHoldings.value } },
  }),
}));
const mockDemo = { value: false };
jest.mock('@/hooks/useAppMode', () => ({ useAppMode: () => ({ user: { email: 'me@example.com' }, isDemo: mockDemo.value }) }));
jest.mock('@/contexts/PrivacyContext', () => ({ usePrivacy: () => ({ isValueVisible: true }) }));
jest.mock('@/components/layout/DashboardLayout', () => ({ DashboardLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
jest.mock('@/components/dashboard/BiggerScreenHint', () => ({ BiggerScreenHint: () => null }));
jest.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({ t: (_k: string, f?: string) => (typeof f === 'string' ? f : _k) }),
}));

afterEach(() => { mockHoldings.value = ONE_LOT; mockDemo.value = false; mockToday.gain = 10_000; mockToday.pct = 0.14; });

const show = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MobilePortfolio />
  </QueryClientProvider>,
);

it('shows the annual return under today\'s change', async () => {
  mockRisk.value = { cagrPercentage: 40.43 };
  show();
  expect(await screen.findByText('+40.4%')).toBeInTheDocument();
  expect(screen.getByText('Annual return')).toBeInTheDocument();
});

it('shows nothing when there is no annual return yet', async () => {
  mockRisk.value = { cagrPercentage: null };
  show();
  await screen.findByText('Portfolio Value');
  expect(screen.queryByText('Annual return')).not.toBeInTheDocument();
});

it('asks the backend in demo mode too: it serves demo risk metrics unauthenticated', async () => {
  mockDemo.value = true;
  mockRisk.value = { cagrPercentage: 11.2 };
  mockGetRisk.mockClear();
  show();
  expect(await screen.findByText('+11.2%')).toBeInTheDocument();
  expect(mockGetRisk).toHaveBeenCalled(); // a re-added `enabled: !isDemo` fails here
});

describe("today's change", () => {
  it('reads a gain as up, in the rise colour with an arrow', async () => {
    show();
    const line = await screen.findByText(/· \+0\.14%/);
    expect(line).toHaveTextContent('▲');
    expect(line.className).toContain('text-rise-700');
  });

  it('reads a day rounding to zero as flat: grey, no arrow, no sign', async () => {
    mockToday.gain = 0.3;
    mockToday.pct = 0.000015;
    show();
    const line = await screen.findByText(/NT\$0 · 0\.00%/);
    expect(line).not.toHaveTextContent(/[▲▼+−]/);
    expect(line.className).toContain('text-gray-500');
  });
});

it('charts the Portfolio wallet only and counts symbols, not lots', async () => {
  const lot = (id: string, totalValue: number, walletType?: string) =>
    ({ ...ONE_LOT[0], id, totalValue, ...(walletType && { walletType }) });
  mockHoldings.value = [
    lot('a', 3_000_000, 'portfolio'), lot('b', 4_000_000),
    { ...lot('life', 500_000, 'life'), symbol: 'CASH-TWD', type: 'cash' },
    { ...lot('emg', 300_000, 'emergency'), symbol: 'CASH-TWD', type: 'cash' },
  ];
  const { container } = show();
  await screen.findByText('100%');
  expect(screen.queryByText('CASH-TWD')).not.toBeInTheDocument();
  expect(container.querySelector('svg text')).toHaveTextContent(/^1$/);
});

it('lists one row per symbol, its lots summed, with the gain over their joint cost', async () => {
  mockHoldings.value = [
    { ...ONE_LOT[0], id: 'a', symbol: 'VT', name: 'Vanguard', totalValue: 3_000_000, totalCost: 2_000_000, gainLossPercentage: 50 },
    { ...ONE_LOT[0], id: 'b', symbol: 'VT', name: 'Vanguard', totalValue: 3_000_000, totalCost: 3_000_000, gainLossPercentage: 0 },
    { ...ONE_LOT[0], id: 'c', totalValue: 1_000_000, totalCost: 1_250_000, gainLoss: -250_000, gainLossPercentage: -20 },
  ];
  const { container } = show();
  await screen.findByText('86%');
  const list = container.querySelector('[data-tour="pf-m-holdings"]') as HTMLElement;
  const symbols = [...list.querySelectorAll('p.font-extrabold.truncate')].map((p) => p.textContent);
  expect(symbols).toEqual(['VT', '0050']); // largest first, one row each
  expect(list).toHaveTextContent('+20.0%'); // 1M gain on 5M cost, not the lots' 50% and 0%
  expect(list).toHaveTextContent('−20.0%');
  expect(list.querySelector('button')).toBeNull(); // 2 rows: no "+N more"
});

it("keeps a goal's lots on their own, badged row", async () => {
  mockHoldings.value = [
    { ...ONE_LOT[0], id: 'a', totalCost: 5_000_000 },
    { ...ONE_LOT[0], id: 'g', totalValue: 1_000_000, totalCost: 900_000, goalId: 'goal-1' },
  ];
  const { container } = show();
  await screen.findByText('100%'); // one symbol in the donut
  const list = container.querySelector('[data-tour="pf-m-holdings"]') as HTMLElement;
  expect(list.querySelectorAll('p.font-extrabold.truncate')).toHaveLength(2);
  expect(list).toHaveTextContent('goals:invest.goalLot');
});

describe('heroValueSize', () => {
  it('steps down as the value grows, so it never runs under the donut', () => {
    expect(heroValueSize('NT$250,000')).toBe('text-[32px]');
    expect(heroValueSize('NT$2,000,000')).toBe('text-[26px]');
    expect(heroValueSize('NT$99,999,999')).toBe('text-[26px]');
    expect(heroValueSize('NT$100,000,000')).toBe('text-[22px]');
  });
});
