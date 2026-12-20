/**
 * Coming back to the dashboard after a while away refetches it, so an edit made
 * in another tab or on another device shows up without pressing Refresh.
 */
jest.unmock('@tanstack/react-query');
const { QueryClient, QueryClientProvider } =
  jest.requireActual('@tanstack/react-query') as typeof import('@tanstack/react-query');

import React from 'react';
import { renderHook } from '@testing-library/react';
import { useRefreshOnReturn, RETURN_REFRESH_AFTER_MS } from '@/hooks/useDataSynchronization';

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('useRefreshOnReturn', () => {
  let now = 1_000_000;
  let client: InstanceType<typeof QueryClient>;

  beforeEach(() => {
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    client = new QueryClient();
    client.setQueryData(['transactions', { limit: 5 }], { rows: ['old'] });
    renderHook(() => useRefreshOnReturn(), {
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
  });
  afterEach(() => {
    setVisibility('visible');
    jest.restoreAllMocks();
  });

  const invalidated = () => client.getQueryCache().find({ queryKey: ['transactions', { limit: 5 }] })!.state.isInvalidated;

  it('refreshes the dashboard data after being away for 30 s or more', () => {
    setVisibility('hidden');
    now += RETURN_REFRESH_AFTER_MS;
    setVisibility('visible');
    expect(invalidated()).toBe(true);
  });

  it('leaves the data alone after a short glance away', () => {
    setVisibility('hidden');
    now += 5_000;
    setVisibility('visible');
    expect(invalidated()).toBe(false);
  });
});
