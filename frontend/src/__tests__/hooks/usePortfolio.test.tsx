/**
 * A second component mounting usePortfolio on the same page reads the cache; a visit
 * after the data has aged still refetches.
 */
import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { usePortfolio } from '@/hooks/usePortfolio';
import { portfolioService } from '@/services/portfolioService';
import { QUERY_KEYS } from '@/hooks/useDataSynchronization';

jest.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { id: 'u1' } } }) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_k: string, d?: string) => d ?? _k }) }));
jest.mock('@/contexts/DemoContext', () => ({ useDemo: () => ({ isDemoMode: false, demoPortfolio: null }) }));
jest.mock('@/contexts/AuthContext', () => ({ useAuthContext: () => ({ isAuthenticated: true }) }));
jest.mock('@/services/portfolioService', () => ({
  portfolioService: { getPortfolio: jest.fn(async () => ({ success: true, data: { holdings: [] } })) },
}));

const getPortfolio = portfolioService.getPortfolio as jest.Mock;

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}

beforeEach(() => getPortfolio.mockClear());

it('fetches once when a second consumer mounts right after the first', async () => {
  const { wrapper } = setup();
  const first = renderHook(() => usePortfolio(), { wrapper });
  await waitFor(() => expect(first.result.current.portfolio).toBeDefined());

  renderHook(() => usePortfolio(), { wrapper });

  expect(getPortfolio).toHaveBeenCalledTimes(1);
});

it('refetches on mount after a change elsewhere invalidated it, however recent', async () => {
  const { client, wrapper } = setup();
  const first = renderHook(() => usePortfolio(), { wrapper });
  await waitFor(() => expect(first.result.current.portfolio).toBeDefined());
  first.unmount();
  await client.invalidateQueries({ queryKey: [QUERY_KEYS.PORTFOLIO] });

  renderHook(() => usePortfolio(), { wrapper });

  await waitFor(() => expect(getPortfolio).toHaveBeenCalledTimes(2));
});

it('refetches on mount once the cached portfolio has aged', async () => {
  const { client, wrapper } = setup();
  client.setQueryData([QUERY_KEYS.PORTFOLIO, 'u1'], { success: true, data: { holdings: [] } }, {
    updatedAt: Date.now() - 60_000,
  });

  renderHook(() => usePortfolio(), { wrapper });

  await waitFor(() => expect(getPortfolio).toHaveBeenCalledTimes(1));
});
