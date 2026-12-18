/**
 * What a CSV file says is what gets imported: an amount with thousands
 * separators used to be cut at its first comma ("1,500" came in as 1).
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { TransactionImportExportModal } from '@/components/transactions/TransactionImportExportModal';
import { downloadCsv } from '@/utils/downloadCsv';
import txEn from '@/locales/en/transactions.json';
import commonEn from '@/locales/en/common.json';

jest.mock('react-hot-toast', () => {
  const toast = Object.assign(jest.fn(), { success: jest.fn(), error: jest.fn() });
  return { __esModule: true, default: toast };
});

jest.mock('@/utils/downloadCsv', () => ({ downloadCsv: jest.fn() }));

const i18n = i18next.createInstance();
i18n.use(initReactI18next).init({
  lng: 'en',
  ns: ['transactions', 'common'],
  defaultNS: 'transactions',
  resources: { en: { transactions: txEn, common: commonEn } },
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
});

const importFile = async (lines: string[], button: RegExp, errorShown?: RegExp) => {
  const onImport = jest.fn().mockResolvedValue({ imported: 1, failed: [] });
  render(
    <I18nextProvider i18n={i18n}>
      <TransactionImportExportModal transactions={[]} onClose={jest.fn()} onImport={onImport} />
    </I18nextProvider>,
  );
  const input = document.body.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File([lines.join('\n')], 'tx.csv', { type: 'text/csv' })] } });
  const importButton = await screen.findByRole('button', { name: button });
  if (errorShown) expect(screen.getByText(errorShown)).toBeInTheDocument();
  fireEvent.click(importButton);
  await waitFor(() => expect(onImport).toHaveBeenCalledTimes(1));
  return onImport.mock.calls[0][0];
};

const HEADER = 'Date,Type,Amount,Currency,Category,Description,Payment Method,Tags';

describe('TransactionImportExportModal imported values', () => {
  it('imports an amount with thousands separators whole', async () => {
    const rows = await importFile(
      [HEADER, '2026-10-01,expense,"1,500",TWD,Food,Dinner,Cash,', '2026-10-02,income,"NT$50,000.00",TWD,Salary,Pay,,'],
      /Import 2 Transactions/,
    );
    expect(rows.map((r: { amount: number }) => r.amount)).toEqual([1500, 50000]);
  });

  it('leaves out a row whose amount is ambiguous and says which', async () => {
    const rows = await importFile(
      [HEADER, '2026-10-01,expense,"1.500,00",TWD,Food,Dinner,Cash,', '2026-10-02,expense,80,TWD,Food,Lunch,Cash,'],
      /Import 1 Transaction\b/,
      /Row 2: Amount must be a positive number/,
    );
    expect(rows.map((r: { amount: number }) => r.amount)).toEqual([80]);
  });

  it('splits tags written by the template (;) and by our own export (,)', async () => {
    const rows = await importFile(
      [HEADER, '2026-10-01,expense,80,TWD,Food,Lunch,Cash,work;meals', '2026-10-02,expense,90,TWD,Food,Lunch,Cash,"trip,kyoto"'],
      /Import 2 Transactions/,
    );
    expect(rows.map((r: { tags: string[] }) => r.tags)).toEqual([['work', 'meals'], ['trip', 'kyoto']]);
  });

  it('turns payment methods into the values the server accepts, and drops one it has no name for', async () => {
    const rows = await importFile(
      [HEADER, ...['信用卡', 'Cash', 'line_pay', 'IOU'].map((pm) => `2026-10-01,expense,80,TWD,Food,Lunch,${pm},`)],
      /Import 4 Transactions/,
    );
    expect(rows.map((r: { paymentMethod?: string }) => r.paymentMethod)).toEqual(['credit_card', 'cash', 'line_pay', undefined]);
  });

  it('describes a row that has no description by its category', async () => {
    const rows = await importFile([HEADER, '2026-10-01,expense,80,TWD,Food,,Cash,'], /Import 1 Transaction\b/);
    expect(rows[0].description).toBe('Food');
  });
});

describe('TransactionImportExportModal template', () => {
  it('downloads through downloadCsv, so its Chinese examples open in Excel', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <TransactionImportExportModal transactions={[]} onClose={jest.fn()} onImport={jest.fn()} />
      </I18nextProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: txEn.importExport.downloadTemplate }));
    expect(downloadCsv).toHaveBeenCalledWith(expect.stringContaining('午餐'), 'transactions_template.csv');
  });

  it('can be imported as downloaded: every payment method in it is one the server knows', async () => {
    const { unmount } = render(
      <I18nextProvider i18n={i18n}>
        <TransactionImportExportModal transactions={[]} onClose={jest.fn()} onImport={jest.fn()} />
      </I18nextProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: txEn.importExport.downloadTemplate }));
    const template = (downloadCsv as jest.Mock).mock.calls.at(-1)[0] as string;
    unmount();

    const rows = await importFile(template.split('\n'), /Import 4 Transactions/);
    expect(rows.map((r: { paymentMethod?: string }) => r.paymentMethod)).toEqual(['credit_card', 'bank_transfer', 'cash', 'credit_card']);
  });
});
