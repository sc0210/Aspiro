/**
 * A holding the server refuses is not an imported one. addHolding answers a
 * signed-in user's refused row with success: false instead of throwing, and the
 * import counted it as saved, said so and closed.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import toast from 'react-hot-toast';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { ImportExportModal } from '@/components/portfolio/ImportExportModal';
import { portfolioService } from '@/services/portfolioService';
import pfEn from '@/locales/en/portfolio.json';
import commonEn from '@/locales/en/common.json';

jest.mock('react-hot-toast', () => {
  const toast = Object.assign(jest.fn(), { success: jest.fn(), error: jest.fn() });
  return { __esModule: true, default: toast };
});

jest.mock('@/services/portfolioService', () => ({
  portfolioService: { addHolding: jest.fn(), deleteHolding: jest.fn() },
}));

const addHolding = portfolioService.addHolding as jest.Mock;
const deleteHolding = portfolioService.deleteHolding as jest.Mock;

const i18n = i18next.createInstance();
i18n.use(initReactI18next).init({
  lng: 'en',
  ns: ['portfolio', 'common'],
  defaultNS: 'portfolio',
  resources: { en: { portfolio: pfEn, common: commonEn } },
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
});

const CSV = [
  'Date,Type,StockID,Currency,Shares,Price per shares,Net income',
  '2026/1/5,Buy,VT,USD,10,100,',
  '2026/1/6,Buy,QQQ,USD,1,500,',
].join('\n');

const existing = [
  { id: 'old-1', symbol: '0050', name: '0050', type: 'etf', quantity: 1, averageCost: 100, currency: 'TWD', exchange: 'TWSE' },
];

const open = async (csv = CSV) => {
  const props = { onClose: jest.fn(), onImportSuccess: jest.fn(), onPartialImport: jest.fn() };
  render(
    <I18nextProvider i18n={i18n}>
      <ImportExportModal holdings={existing} {...props} />
    </I18nextProvider>,
  );
  const input = document.body.querySelector('input[type="file"]') as HTMLInputElement;
  // jsdom's File has no text(), which the modal reads the upload with.
  const file = Object.assign(new File([csv], 'holdings.csv', { type: 'text/csv' }), { text: async () => csv });
  fireEvent.change(input, { target: { files: [file] } });
  await screen.findByRole('button', { name: 'Import 2 Lots' });
  return props;
};

const symbolsSent = () => addHolding.mock.calls.map(([h]) => h.symbol);

describe('ImportExportModal when the server refuses a row', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    addHolding
      .mockReset()
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ success: false, message: 'No such symbol' })
      .mockResolvedValue({ success: true });
    deleteHolding.mockResolvedValue({ success: true });
  });

  it('says which row failed, and importing again sends only that one', async () => {
    const props = await open();
    fireEvent.click(screen.getByRole('button', { name: 'Import 2 Lots' }));

    const retry = await screen.findByRole('button', { name: 'Import 1 Lot' });
    expect(screen.getByText(/QQQ \(2026-01-06\): No such symbol/)).toBeInTheDocument();
    expect(toast.error).toHaveBeenCalledWith('Imported 1 of 2 holdings — 1 failed');
    expect(props.onClose).not.toHaveBeenCalled();
    expect(props.onPartialImport).toHaveBeenCalledTimes(1);

    fireEvent.click(retry);
    await waitFor(() => expect(props.onImportSuccess).toHaveBeenCalledTimes(1));
    expect(symbolsSent()).toEqual(['VT', 'QQQ', 'QQQ']);
  });

  it('never offers a row again when the server may have saved it', async () => {
    addHolding.mockReset()
      .mockResolvedValueOnce({ success: false, message: 'Request timeout', unconfirmed: true })
      .mockResolvedValue({ success: true });
    const props = await open();
    fireEvent.click(screen.getByRole('button', { name: 'Import 2 Lots' }));

    // VT may be saved; QQQ was not sent, so it is what is left to import.
    const rest = await screen.findByRole('button', { name: 'Import 1 Lot' });
    expect(screen.getByText(/VT \(2026-01-05\): the server did not confirm it/)).toBeInTheDocument();
    expect(symbolsSent()).toEqual(['VT']);

    fireEvent.click(rest);
    await waitFor(() => expect(props.onImportSuccess).toHaveBeenCalledTimes(1));
    expect(symbolsSent()).toEqual(['VT', 'QQQ']);
  });

  it('keeps listing the rows the file got wrong', async () => {
    await open(`${CSV}\n2026/1/7,Buy,SPY,USD,0,500,`);
    fireEvent.click(screen.getByRole('button', { name: 'Import 2 Lots' }));

    await screen.findByRole('button', { name: 'Import 1 Lot' });
    expect(screen.getByText(/QQQ \(2026-01-06\): No such symbol/)).toBeInTheDocument();
    expect(screen.getByText(/Row 4:/)).toBeInTheDocument();
  });

  it('does not delete the saved rows when a replace is finished off', async () => {
    const props = await open();
    fireEvent.click(document.body.querySelector('input[type="radio"][value="replace"]') as HTMLInputElement);
    fireEvent.click(screen.getByRole('button', { name: 'Import 2 Lots' }));
    fireEvent.click(await screen.findByRole('button', { name: pfEn.importReplaceConfirm.confirm }));

    fireEvent.click(await screen.findByRole('button', { name: 'Import 1 Lot' }));
    await waitFor(() => expect(props.onImportSuccess).toHaveBeenCalledTimes(1));
    expect(deleteHolding.mock.calls).toEqual([['old-1']]);
    expect(symbolsSent()).toEqual(['VT', 'QQQ', 'QQQ']);
  });
});
