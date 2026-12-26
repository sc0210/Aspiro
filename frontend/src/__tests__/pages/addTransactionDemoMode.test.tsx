import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AddTransactionPage from '@/app/transactions/add/page';
import AddInvestmentPage from '@/app/portfolio/add/page';
import { useDemo } from '@/contexts/DemoContext';
import { useModeAwareUI } from '@/hooks/useAppMode';
import { transactionService } from '@/services/transactionService';
import { portfolioService } from '@/services/portfolioService';
import toast from 'react-hot-toast';

const mockPush = jest.fn();
let mockQuery = '';

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn() }),
  usePathname: () => '/transactions/add',
  useSearchParams: () => new URLSearchParams(mockQuery),
}));

jest.mock('@/contexts/DemoContext', () => ({
  useDemo: jest.fn(),
}));

// A child reads useAuthContext, which throws unless wrapped in
// AuthContextProvider. Mocking it is lighter than standing up the provider (and
// with it NextAuth's SessionProvider) just to render this page in demo mode.
jest.mock('@/contexts/AuthContext', () => ({
  useAuthContext: () => ({
    mode: 'demo' as const,
    isAuthenticated: false,
    isDemo: true,
    user: null,
    canPersistData: false,
    session: null,
    status: 'unauthenticated' as const,
  }),
}));

// The factory replaces the WHOLE module. The page itself only calls
// useModeAwareUI, but child components call useAppMode — and a missing entry
// surfaces as "useAppMode is not a function" pointing at the child rather than
// at this mock. These tests are all demo-mode, so return a demo state.
jest.mock('@/hooks/useAppMode', () => ({
  useModeAwareUI: jest.fn(),
  useAppMode: () => ({
    mode: 'demo' as const,
    isAuthenticated: false,
    isDemo: true,
    user: null,
    canPersistData: false,
    session: null,
    status: 'unauthenticated' as const,
    isLoading: false,
  }),
}));

jest.mock('@/services/transactionService', () => ({
  transactionService: {
    createTransaction: jest.fn(),
    createTransfer: jest.fn(),
  },
}));

jest.mock('@/services/portfolioService', () => ({
  portfolioService: {
    getPortfolio: jest.fn().mockResolvedValue({ success: true, data: { holdings: [] } }),
    sellHolding: jest.fn(),
    addHolding: jest.fn(),
  },
}));

jest.mock('@/services/loanService', () => ({
  loanService: { getLoans: jest.fn().mockResolvedValue({ success: true, data: [] }) },
}));

// Whole-module mock again: children run useQuery/useMutation via the app's data
// hooks, so those have to exist here too. Idle stubs are enough — this suite is
// about the demo write path, not about fetching.
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn(), setQueryData: jest.fn(), cancelQueries: jest.fn() }),
  useQuery: () => ({ data: undefined, isLoading: false, isError: false, error: null, refetch: jest.fn() }),
  useMutation: () => ({ mutate: jest.fn(), mutateAsync: jest.fn(), isPending: false, isError: false }),
}));

jest.mock('@/hooks/useDataSynchronization', () => ({
  QUERY_KEYS: { TRANSACTIONS: 'transactions', PORTFOLIO: 'portfolio' },
  invalidateDashboardData: jest.fn(),
}));

jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: { success: jest.fn(), error: jest.fn() },
}));

// t() must honour the inline default, as i18next does. The page renders
// t('transactions:form.descriptionPlaceholder', "What's this for?"), so a
// key-echoing stub makes every by-text/by-placeholder query miss.
jest.mock('react-i18next', () => ({
  // i18next calls .use(initReactI18next) at import time; a mock without it
  // makes lib/i18n throw and the whole suite dies before any test runs.
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({
    t: (k: string, d?: unknown) => {
      if (typeof d === 'string') return d;
      if (d && typeof d === 'object' && 'defaultValue' in (d as Record<string, unknown>)) {
        return (d as { defaultValue: string }).defaultValue;
      }
      return k;
    },
  }),
}));

jest.mock('@/components/layout/DashboardLayout', () => ({
  DashboardLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

jest.mock('@/utils/formatters', () => ({
  localDateString: () => '2026-05-23',
  formatCurrency: (n: number, c: string) => `${c} ${n}`,
}));

const mockUseDemo = useDemo as jest.Mock;
const mockUseModeAwareUI = useModeAwareUI as jest.Mock;
const mockToast = toast as unknown as { success: jest.Mock; error: jest.Mock };

function setupDemoMode(isDemo = true) {
  const addDemoTransaction = jest.fn();
  mockUseDemo.mockReturnValue({ addDemoTransaction, isDemoMode: isDemo });
  mockUseModeAwareUI.mockReturnValue({ isDemo, getModeMessage: () => '', getModeIndicator: () => ({}) });
  return { addDemoTransaction };
}

async function fillAndSubmitExpenseForm(user: ReturnType<typeof userEvent.setup>) {
  // Amount — use userEvent for reliable number input handling
  const amountInput = screen.getAllByPlaceholderText('0')[0];
  await user.clear(amountInput);
  await user.type(amountInput, '250');
  // Description
  const descInput = screen.getByPlaceholderText("What's this for?");
  await user.clear(descInput);
  await user.type(descInput, 'Coffee');
  // Category — the Food group saves as Dining on its own
  await user.click(screen.getByRole('button', { name: /^Food$/i }));
  // Submit: the label says what is saved, "Add expense · <amount>".
  await user.click(screen.getByRole('button', { name: /^Add expense/i }));
}

describe('AddTransactionPage — demo mode', () => {
  beforeEach(() => jest.clearAllMocks());

  it('calls addDemoTransaction instead of the real API for income/expense', async () => {
    const user = userEvent.setup();
    const { addDemoTransaction } = setupDemoMode(true);
    render(<AddTransactionPage />);

    await fillAndSubmitExpenseForm(user);

    await waitFor(() => {
      expect(addDemoTransaction).toHaveBeenCalledTimes(1);
      expect(transactionService.createTransaction).not.toHaveBeenCalled();
    });
  });

  it('shows a demo success toast', async () => {
    const user = userEvent.setup();
    setupDemoMode(true);
    render(<AddTransactionPage />);

    await fillAndSubmitExpenseForm(user);

    await waitFor(() => {
      expect(mockToast.success).toHaveBeenCalledWith(
        expect.stringContaining('sign up')
      );
    });
  });

  it('navigates to /transactions after demo submit', async () => {
    const user = userEvent.setup();
    setupDemoMode(true);
    render(<AddTransactionPage />);

    await fillAndSubmitExpenseForm(user);

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/transactions');
    });
  });

  it('calls the real API when NOT in demo mode', async () => {
    const user = userEvent.setup();
    setupDemoMode(false);
    (transactionService.createTransaction as jest.Mock).mockResolvedValue({ success: true });
    render(<AddTransactionPage />);

    await fillAndSubmitExpenseForm(user);

    await waitFor(() => {
      expect(transactionService.createTransaction).toHaveBeenCalledTimes(1);
    });
  });

  it('records a demo transfer as two linked legs, with a simulated toast and no API call', async () => {
    const user = userEvent.setup();
    const { addDemoTransaction } = setupDemoMode(true);
    render(<AddTransactionPage />);

    await user.click(screen.getByText('Transfer'));
    const amountInput = screen.getAllByPlaceholderText('0')[0];
    await user.clear(amountInput);
    await user.type(amountInput, '500');
    const descriptionInput = screen.queryByPlaceholderText("What's this for?");
    if (descriptionInput) {
      await user.clear(descriptionInput);
      await user.type(descriptionInput, 'Wallet transfer');
    }
    await user.click(screen.getByRole('button', { name: /^Transfer .* → /i }));

    await waitFor(() => {
      expect(mockToast.success).toHaveBeenCalledWith('common:demoAlert.changesSimulated');
    });
    // It used to report success and add nothing, so the transfer never showed
    // in the list. Both legs now land in demo state, sharing one group id.
    expect(addDemoTransaction).toHaveBeenCalledTimes(2);
    const legs = addDemoTransaction.mock.calls.map(([leg]) => leg);
    expect(legs.map((l) => l.type).sort()).toEqual(['expense', 'income']);
    expect(legs[0].transferGroupId).toBeTruthy();
    expect(legs[0].transferGroupId).toBe(legs[1].transferGroupId);
    expect(legs.every((l) => l.amount === 500)).toBe(true);
    const { transactionService } = jest.requireMock('@/services/transactionService');
    expect(transactionService.createTransfer).not.toHaveBeenCalled();
  });

  it('Save & add another keeps the run (date, wallet) and clears the entry, staying on the form', async () => {
    const user = userEvent.setup();
    const { addDemoTransaction } = setupDemoMode(true);
    render(<AddTransactionPage />);

    await user.click(screen.getByRole('button', { name: 'Emergency Wallet' }));
    const amountInput = screen.getAllByPlaceholderText('0')[0];
    await user.type(amountInput, '80');
    await user.type(screen.getByPlaceholderText("What's this for?"), 'Taxi');
    await user.click(screen.getByRole('button', { name: /Transport/i }));
    await user.click(screen.getByRole('button', { name: 'Save & add another' }));

    await waitFor(() => expect(addDemoTransaction).toHaveBeenCalledTimes(1));
    expect(addDemoTransaction.mock.calls[0][0]).toMatchObject({ amount: 80, walletType: 'emergency', category: 'Transportation' });
    expect(mockPush).not.toHaveBeenCalled();
    // Cleared for the next entry...
    expect(screen.getAllByPlaceholderText('0')[0]).toHaveValue('');
    expect(screen.getByPlaceholderText("What's this for?")).toHaveValue('');
    // ...while the wallet stays as picked.
    expect(screen.getByRole('button', { name: 'Emergency Wallet' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('does not carry a buy price into a sale (it was sent as the sell price, and P/L with it)', async () => {
    const user = userEvent.setup();
    setupDemoMode(false);
    const { portfolioService } = jest.requireMock('@/services/portfolioService');
    portfolioService.getPortfolio.mockResolvedValue({
      success: true,
      data: { holdings: [{ id: 'h1', symbol: '0050', name: 'Taiwan 50', quantity: 10, currency: 'TWD', walletType: 'portfolio' }] },
    });
    portfolioService.sellHolding.mockResolvedValue({
      success: true,
      data: { quantitySold: 10, symbol: '0050', netProceeds: 2000, realizedGainLoss: 100 },
    });
    render(<AddTransactionPage />);

    await user.click(screen.getByRole('button', { name: /^Invest/ }));
    await user.type(document.getElementById('tx-invest-priceperunit')!, '999');
    await user.click(screen.getByRole('button', { name: 'Sell Asset' }));
    await user.click(await screen.findByRole('button', { name: /0050/ }));

    expect(document.getElementById('tx-invest-sell-price')).toHaveValue('');
    await user.click(screen.getByRole('button', { name: 'Record Sale' }));

    await waitFor(() => expect(portfolioService.sellHolding).toHaveBeenCalled());
    expect(portfolioService.sellHolding.mock.calls[0][0]).toMatchObject({ holdingId: 'h1', quantity: 10, price: undefined });
  });

  it('Enter in a field is a plain save, not "add another"', async () => {
    const user = userEvent.setup();
    setupDemoMode(true);
    render(<AddTransactionPage />);
    await user.type(screen.getAllByPlaceholderText('0')[0], '40');
    await user.click(screen.getByRole('button', { name: /^Food$/i }));
    await user.type(screen.getByPlaceholderText("What's this for?"), 'Tea{Enter}');
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/transactions'));
  });
});

describe('AddTransactionPage — investments', () => {
  beforeEach(() => jest.clearAllMocks());

  it('sells with fees, tax and notes, on the chosen day', async () => {
    const user = userEvent.setup();
    setupDemoMode(false);
    (portfolioService.getPortfolio as jest.Mock).mockResolvedValue({
      success: true,
      // Two lots of one symbol sell as one position.
      data: { holdings: ['h1', 'h2'].map((id) => ({ id, symbol: 'VT', name: 'VT', quantity: 2.5, currentPrice: 150, currency: 'USD', walletType: 'portfolio' })) },
    });
    (portfolioService.sellHolding as jest.Mock).mockResolvedValue({
      success: true, data: { quantitySold: 4, symbol: 'VT', netProceeds: 593, realizedGainLoss: 1 },
    });
    render(<AddTransactionPage />);
    await user.click(screen.getByRole('button', { name: /investment/i }));
    await user.click(screen.getByRole('button', { name: 'Sell Asset' }));
    await user.click(await screen.findByRole('button', { name: /VT/ }));
    await user.clear(screen.getByLabelText(/Quantity to Sell/));
    await user.type(screen.getByLabelText(/Quantity to Sell/), '4');
    await user.type(screen.getByLabelText(/Brokerage Fee/), '5');
    await user.type(screen.getByLabelText(/Transaction Tax/), '2');
    await user.type(screen.getByLabelText(/Notes/), 'trim');
    expect(screen.getByText('593')).toBeInTheDocument(); // 4 x the 150 market price - 7
    // A past day has its own price: today's is neither shown nor sent for it.
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-05-20' } });
    await user.click(screen.getByRole('button', { name: 'Record Sale' }));
    expect(screen.getByRole('alert')).toHaveTextContent("Enter that day's price.");
    expect(portfolioService.sellHolding).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/Price \/ Unit/), '100');
    expect(screen.getByText('393')).toBeInTheDocument(); // 4 x 100 - 7
    await user.click(screen.getByRole('button', { name: 'Record Sale' }));
    await waitFor(() => expect(portfolioService.sellHolding).toHaveBeenCalledWith({
      holdingId: 'h1', quantity: 4, price: 100, fees: 5, taxes: 2, notes: 'trim',
      transactionDate: '2026-05-20T00:00:00.000Z',
    }));
  });

  const buy = async (user: ReturnType<typeof userEvent.setup>, symbol: string) => {
    setupDemoMode(false);
    (portfolioService.addHolding as jest.Mock).mockResolvedValue({ success: true });
    render(<AddTransactionPage />);
    await user.click(screen.getByRole('button', { name: /investment/i }));
    await user.type(screen.getByLabelText(/^Symbol/), symbol);
    await user.type(screen.getByLabelText(/^Quantity/), '3');
  };
  const submitBuy = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: 'Buy & Add to Portfolio' }));
    await waitFor(() => expect(portfolioService.addHolding).toHaveBeenCalled());
    return (portfolioService.addHolding as jest.Mock).mock.calls[0][0];
  };

  it('fills the exchange from the ticker, and keeps a picked one', async () => {
    const user = userEvent.setup();
    await buy(user, '00679B');
    await user.type(screen.getByLabelText(/Price \/ Unit/), '30');
    expect(screen.getByLabelText('Exchange')).toHaveValue('TWSE');
    await user.clear(screen.getByLabelText(/^Symbol/));
    await user.type(screen.getByLabelText(/^Symbol/), 'AAPL');
    expect(screen.getByLabelText('Exchange')).toHaveValue('NYSE');
    await user.selectOptions(screen.getByLabelText('Exchange'), 'NASDAQ');
    await user.selectOptions(screen.getByLabelText(/^Sector/), 'Technology');
    expect(await submitBuy(user)).toMatchObject({
      symbol: 'AAPL', exchange: 'NASDAQ', sector: 'Technology', currency: 'USD', averageCost: 30,
    });
  });

  it('buys more of a holding as it is held, in a lot of its own', async () => {
    const user = userEvent.setup();
    (portfolioService.getPortfolio as jest.Mock).mockResolvedValue({
      success: true,
      data: { holdings: [{ id: 'h1', symbol: 'D05.SI', name: 'DBS', quantity: 5, currency: 'SGD', type: 'etf', exchange: 'SGX', sector: 'Financial Services', walletType: 'portfolio' }] },
    });
    await buy(user, 'D05.SI');
    await user.type(screen.getByLabelText(/Price \/ Unit/), '40');
    expect(screen.getByLabelText('Exchange')).toHaveValue('SGX');
    expect(await submitBuy(user)).toMatchObject({
      name: 'DBS', type: 'etf', exchange: 'SGX', currency: 'SGD', sector: 'Financial Services',
    });
    expect((portfolioService.addHolding as jest.Mock).mock.calls[0][1]).toBeUndefined();
  });

  it('needs a date', async () => {
    const user = userEvent.setup();
    (portfolioService.getPortfolio as jest.Mock).mockResolvedValue({ success: true, data: { holdings: [] } });
    await buy(user, 'AAPL');
    await user.type(screen.getByLabelText(/Price \/ Unit/), '40');
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '' } });
    expect(screen.getByLabelText('Date')).toBeInvalid();
    await user.click(screen.getByRole('button', { name: 'Buy & Add to Portfolio' }));
    expect(portfolioService.addHolding).not.toHaveBeenCalled();
  });

  it('offers no cash: that is a transfer', async () => {
    await buy(userEvent.setup(), 'AAPL');
    expect(screen.getByRole('button', { name: 'REIT' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cash/Savings' })).not.toBeInTheDocument();
  });

  // /portfolio/add is this same form, without the type picker.
  it('opened from a holding on the portfolio, sells that holding and returns there', async () => {
    const user = userEvent.setup();
    setupDemoMode(false);
    mockQuery = 'side=sell&holding=b2';
    const lot = (id: string, symbol: string) => ({ id, symbol, name: symbol, quantity: 2, averageCost: 100, currentPrice: 150, currency: 'TWD', type: 'etf', walletType: 'portfolio' });
    (portfolioService.getPortfolio as jest.Mock).mockResolvedValue({
      success: true, data: { holdings: [lot('a1', '0050'), lot('b1', '006208'), lot('b2', '006208'), { ...lot('c1', 'CASH-TWD'), type: 'cash' }] },
    });
    (portfolioService.sellHolding as jest.Mock).mockResolvedValue({
      success: true, data: { quantitySold: 4, symbol: '006208', netProceeds: 600, realizedGainLoss: 200 },
    });
    render(<AddInvestmentPage />);
    expect(await screen.findByRole('button', { name: /006208/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: /^Expense/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /CASH-TWD/ })).not.toBeInTheDocument();
    expect(screen.getByText(/\+200 \(\+50\.00%\)/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Record Sale' }));
    await waitFor(() => expect(portfolioService.sellHolding).toHaveBeenCalledWith(expect.objectContaining({ holdingId: 'b1', quantity: 4 })));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/portfolio'));
    mockQuery = '';
  });
});
