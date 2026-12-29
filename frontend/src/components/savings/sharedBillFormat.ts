import { formatCurrency } from '@/utils/formatters';
import type { SplitOut } from '@/shared/types';

/** "Dec 1", or "Dec 1, 2027" when it isn't this year. */
export const shortDate = (isoDay: string, locale: string) => {
  const d = new Date(`${isoDay}T00:00:00`);
  const thisYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(locale, thisYear ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' });
};

/** "Sat, Dec 13": the heading over a day's bills, under its month's. */
export const dayLabel = (isoDay: string, locale: string) =>
  new Date(`${isoDay}T00:00:00`).toLocaleDateString(locale, { month: 'short', day: 'numeric', weekday: 'short' });

export const money = (value: number, currency: string) =>
  formatCurrency(Math.abs(value), currency, currency === 'TWD' ? { precision: 0 } : {});

export const STATUS_STYLE: Record<SplitOut['status'], string> = {
  proposed: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-200',
  active: 'bg-prosperity-100 text-prosperity-800 dark:bg-prosperity-900/30 dark:text-prosperity-200',
  declined: 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300',
  voided: 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300',
};
