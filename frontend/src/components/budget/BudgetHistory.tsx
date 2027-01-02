import { useTranslation } from 'react-i18next';
import { Card } from '@/components/ui/Card';
import { BUDGET_GROUPS, followsLabel } from '@/lib/budget/groups';
import type { BudgetLine, BudgetOverview } from '@/services/budgetService';
import { cn } from '@/utils/cn';

const CAPTION = 'text-xs text-gray-500 dark:text-gray-400';
const average = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;

/** The months before this one against today's limit: is the limit one that can be kept? */
export function LineHistory({ line, money }: { line: BudgetLine; money: (v: number) => string }) {
  const { t } = useTranslation('common');
  const top = Math.max(line.amount, line.spent, ...line.history);
  const over = line.history.filter((v) => v > line.amount).length;
  return (
    <span className="block w-52 shrink-0">
      <span className="relative flex h-10 items-end gap-1" aria-hidden="true">
        {[...line.history, line.spent].map((v, i, all) => (
          <span key={i} style={{ height: `${Math.max((v / top) * 100, 4)}%` }}
            className={cn('flex-1 rounded-sm', v > line.amount ? 'bg-error-400' : i === all.length - 1 ? 'bg-primary-500' : 'bg-gray-300 dark:bg-gray-600')} />
        ))}
        <span className="absolute inset-x-0 border-t border-dashed border-gray-500 dark:border-gray-400" style={{ bottom: `${(line.amount / top) * 100}%` }} />
      </span>
      <span className={cn('mt-1 block', CAPTION)}>
        {t('budget.history.average', { amount: money(average(line.history)) })}
        {over > 0 && ` · ${t('budget.history.over', { count: over })}`}
      </span>
    </span>
  );
}

type GroupRow = (typeof BUDGET_GROUPS)[number] & { values: number[]; average: number; /** Instead of the group's own name. */ label?: string };

/** The groups with any spending, the dearest first, averaged over columns `from` up to `to`. */
export function groupRows(groupMonths: Record<string, number[]>, from: number, to: number): GroupRow[] {
  return BUDGET_GROUPS.flatMap((g) => {
    const values = groupMonths[g.value] ?? [];
    return values.some((v) => v > 0) ? [{ ...g, values, average: to > from ? average(values.slice(from, to)) : 0 }] : [];
  }).sort((a, b) => b.average - a.average);
}

/** Groups down, months across. A month well above the group's average stands out. */
export function GroupTable({ rows, heads, averaged: [from, to], money, withTotal = false, below = [], onHead }: {
  rows: GroupRow[]; heads: string[]; averaged: [number, number]; money: (v: number) => string; withTotal?: boolean;
  /** Rows to read the total against. */
  below?: { label: string; values: number[] }[];
  /** Opens the month in column `i`; without it the heads are plain text. */
  onHead?: (i: number) => void;
}) {
  const { t } = useTranslation(['common', 'transactions']);
  const months = rows[0].values.map((_, i) => rows.reduce((sum, r) => sum + r.values[i], 0));
  // A year's fourteen columns only fit a laptop a little closer together.
  const cell = cn('py-2 text-right tabular-nums', withTotal ? 'pl-2' : 'pl-3');
  const sum = (values: number[]) => values.reduce((total, v) => total + v, 0);
  return (
    <table className="w-full text-sm text-gray-700 dark:text-gray-300">
      <thead className={CAPTION}>
        <tr>
          <th scope="col" className="py-2 text-left font-medium">{t('budget.history.group')}</th>
          {heads.map((head, i) => (
            <th key={head} scope="col" className={cn(cell, 'font-medium')}>
              {onHead ? (
                <button type="button" onClick={() => onHead(i)}
                  className="-my-2 min-h-[44px] whitespace-nowrap rounded text-primary-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:text-primary-400">{head}</button>
              ) : head}
            </th>
          ))}
          {withTotal && <th scope="col" className={cn(cell, 'font-medium')}>{t('budget.history.total')}</th>}
          <th scope="col" className={cn(cell, 'font-medium')}>{t('budget.history.averageHead')}</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-gray-100 border-y border-gray-100 dark:divide-gray-700 dark:border-gray-700">
        {rows.map((r) => (
          <tr key={r.value}>
            <th scope="row" className="whitespace-nowrap py-2 text-left font-medium text-gray-900 dark:text-white"><span aria-hidden="true">{r.icon} </span>{r.label ?? followsLabel(r.value, t)}</th>
            {r.values.map((v, i) => (
              <td key={i} className={cn(cell, to > from && v > 0 && v >= r.average * 1.25 && 'bg-amber-50 font-semibold text-amber-800 dark:bg-amber-900/20 dark:text-amber-300')}>{money(v)}</td>
            ))}
            {withTotal && <td className={cn(cell, 'font-semibold')}>{money(sum(r.values))}</td>}
            <td className={cell}>{money(r.average)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot className="font-semibold text-gray-900 dark:text-white">
        {[{ label: t('budget.history.total'), values: months }, ...below].map(({ label, values }) => (
          <tr key={label}>
            <th scope="row" className="whitespace-nowrap py-2 text-left">{label}</th>
            {values.map((v, i) => <td key={i} className={cell}>{money(v)}</td>)}
            {withTotal && <td className={cell}>{money(sum(values))}</td>}
            <td className={cell}>{money(to > from ? average(values.slice(from, to)) : 0)}</td>
          </tr>
        ))}
      </tfoot>
    </table>
  );
}

/** What each group cost in the last months, against its average. */
export function GroupHistory({ overview: o, money }: { overview: BudgetOverview; money: (v: number) => string }) {
  const { t, i18n } = useTranslation('common');
  const past = o.past_months.length;
  const rows = groupRows(o.group_months, 0, past);
  if (rows.length === 0) return null;
  const month = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(i18n?.language || 'en', { month: 'short', timeZone: 'UTC' });
  return (
    <Card className="col-span-3 space-y-3">
      <div>
        <h2 className="text-base font-semibold text-gray-900 dark:text-white">{t('budget.history.title')}</h2>
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('budget.history.hint')}</p>
      </div>
      <GroupTable rows={rows} heads={[...o.past_months.map(month), t('budget.history.thisMonth')]} averaged={[0, past]} money={money} />
    </Card>
  );
}
