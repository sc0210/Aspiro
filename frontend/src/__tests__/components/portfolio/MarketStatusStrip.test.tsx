/**
 * The exchange-rate credit: the open rate feed's terms ask for it wherever its
 * rates show, so it appears beside a live rate and nowhere else.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { PortfolioHolding } from '@/shared/types';

jest.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: jest.fn() },
  useTranslation: () => ({
    t: (_key: string, fallback?: string) => fallback ?? _key,
    i18n: { language: 'en' },
  }),
}));

let fetched: Record<string, number> | undefined;
jest.mock('@/hooks/useExchangeRates', () => ({
  useExchangeRates: () => ({ data: fetched ? { rates: fetched } : undefined }),
}));

import { MarketStatusStrip } from '@/components/portfolio/MarketStatusStrip';

const holding = (currency: string) => ({ id: currency, symbol: 'X', currency }) as unknown as PortfolioHolding;
const credit = () => screen.queryByRole('link', { name: 'Rates by Exchange Rate API' });

it('credits the rate source beside a live rate', () => {
  fetched = { USD: 31.9 };
  render(<MarketStatusStrip holdings={[holding('USD')]} />);
  expect(screen.getByText('USD/TWD')).toBeInTheDocument();
  expect(credit()).toHaveAttribute('href', 'https://www.exchangerate-api.com');
});

it('shows no credit when no foreign rate is in use', () => {
  fetched = { USD: 31.9 };
  render(<MarketStatusStrip holdings={[holding('TWD')]} />);
  expect(credit()).not.toBeInTheDocument();
});
