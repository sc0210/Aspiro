/**
 * Utility functions for portfolio CSV/XLSX import/export.
 * Keeping these separate from the modal makes them unit-testable.
 */

import { parseCsvNumber, parseCsvRows } from './csvParse';

interface ParsedCsvRow {
  symbol: string;
  name: string;
  type: string;
  currency: string;
  exchange: string;
  quantity: number;
  averageCost: number;
  purchaseDate?: string;
  transactionType?: string;
  /** Row in the file (the header is 1): skipped sell rows shift the list's own index. */
  rowNumber?: number;
}

export interface ValidatedHolding extends ParsedCsvRow {
  name: string;
  type: string;
  exchange: string;
}

/**
 * Normalise YYYY/MM/DD → YYYY-MM-DD (ISO). Already ISO strings pass through unchanged.
 * Excel re-saves a CSV date as 2025/1/3, and the server refuses a month or day of one digit.
 */
export function normalizeDate(value: string): string {
  const day = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(value);
  if (day) return `${day[1]}-${day[2].padStart(2, '0')}-${day[3].padStart(2, '0')}`;
  return value.replace(/\//g, '-');
}

/**
 * Parse a portfolio CSV text.
 * Supports the new trade-log format (Date / Type / StockID / Currency / Shares / Price per shares / Net income)
 * and the legacy snapshot format (Symbol / Name / Type / Quantity / Average Cost / Currency / Exchange …).
 * Sell rows (賣出 / sell) are skipped — holdings are buy-only.
 */
export function parsePortfolioCSV(text: string): ParsedCsvRow[] {
  const lines = parseCsvRows(text);
  if (lines.length < 2) throw new Error('CSV file is empty or has no data rows');

  const headers = lines[0].map(h => h.toLowerCase());
  const isNewFormat = headers.includes('stockid') || headers.includes('price per shares');
  const rows: ParsedCsvRow[] = [];

  for (let i = 1; i < lines.length; i++) {
    const values = lines[i];
    const row: Partial<ParsedCsvRow> & { transactionType?: string } = { rowNumber: i + 1 };

    headers.forEach((header, idx) => {
      const value = values[idx] ?? '';

      if (isNewFormat) {
        switch (header) {
          case 'date':
            row.purchaseDate = normalizeDate(value) || undefined;
            break;
          case 'type':
            row.transactionType = value;
            break;
          case 'stockid':
            row.symbol = value.toUpperCase();
            row.name = value.toUpperCase();
            break;
          case 'currency':
            row.currency = value.toUpperCase();
            row.exchange = value === 'TWD' ? 'TWSE' : 'US';
            break;
          case 'shares':
            row.quantity = parseCsvNumber(value);
            break;
          case 'price per shares':
            row.averageCost = parseCsvNumber(value);
            break;
          // Net income is derived — ignored on import
        }
      } else {
        // Legacy snapshot format
        switch (header) {
          case 'symbol':       row.symbol = value.toUpperCase(); break;
          case 'name':         row.name = value; break;
          case 'type':         row.type = value.toLowerCase(); break;
          case 'quantity':     row.quantity = parseCsvNumber(value); break;
          case 'average cost':
          case 'averagecost':  row.averageCost = parseCsvNumber(value); break;
          case 'currency':     row.currency = value.toUpperCase(); break;
          case 'exchange':     row.exchange = value; break;
          case 'purchase date':
          case 'purchasedate': row.purchaseDate = normalizeDate(value) || undefined; break;
        }
      }
    });

    if (isNewFormat) {
      if (/賣出|sell/i.test(row.transactionType ?? '')) continue;
      if (!row.type) row.type = 'stock';
    }

    rows.push(row as ParsedCsvRow);
  }

  return rows;
}

const VALID_TYPES = [
  'stock', 'etf', 'crypto', 'cryptocurrency',
  'bond', 'mutual_fund', 'reit', 'commodity', 'cash', 'lending',
];

/**
 * Validate parsed CSV rows.
 * Fills in optional defaults (name, type, exchange) that the new format omits.
 * Returns { valid, errors } — errors reference the original 1-based row numbers.
 */
export function validatePortfolioImportData(
  data: ParsedCsvRow[],
): { valid: ValidatedHolding[]; errors: string[] } {
  const valid: ValidatedHolding[] = [];
  const errors: string[] = [];

  data.forEach((row, index) => {
    const rowNum = row.rowNumber ?? index + 2; // +2: row 1 is header

    if (!row.symbol) {
      errors.push(`Row ${rowNum}: StockID / Symbol is required`);
      return;
    }

    // Fill defaults for fields the new format omits
    const name = row.name || row.symbol;
    const type = (row.type || 'stock').toLowerCase();
    const exchange = row.exchange || (row.currency === 'TWD' ? 'TWSE' : 'US');

    if (isNaN(row.quantity) || row.quantity <= 0) {
      errors.push(`Row ${rowNum}: Shares must be a positive number`);
      return;
    }
    if (isNaN(row.averageCost) || row.averageCost <= 0) {
      errors.push(`Row ${rowNum}: Price per shares must be a positive number`);
      return;
    }
    if (!row.currency) {
      errors.push(`Row ${rowNum}: Currency is required`);
      return;
    }
    if (!VALID_TYPES.includes(type)) {
      errors.push(`Row ${rowNum}: Invalid type "${type}". Must be one of: ${VALID_TYPES.join(', ')}`);
      return;
    }
    if (row.purchaseDate) {
      const day = row.purchaseDate.slice(0, 10);
      const d = new Date(day);
      // new Date also reads 1-3-2025, and 2025-02-31 as 3 March; the server refuses both.
      if (isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== day) {
        errors.push(`Row ${rowNum}: Invalid date format. Use YYYY/MM/DD or YYYY-MM-DD`);
        return;
      }
    }

    valid.push({ ...row, name, type, exchange });
  });

  return { valid, errors };
}

