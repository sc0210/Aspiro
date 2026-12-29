'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { usePrivacy } from '@/contexts/PrivacyContext';
import { BUDGET_GROUPS, budgetGroupOf, followsLabel, type BudgetGroup } from '@/lib/budget/groups';
import { CATEGORIES } from '@/components/transactions/TransactionFormFields';
import { incomeSourceOf, PASS_THROUGH_SLICE, type IncomeSource } from '@/lib/review/incomeSources';
import { categoryLabel } from '@/lib/transactions/categoryLabel';
import type { Transaction } from '@/shared/types';
import { cn } from '@/utils/cn';
import { getExpenseGroupKey, isPassThrough, isWalletTransfer } from '@/utils/expenseGroups';
import { formatTWD, toTWD } from '@/utils/formatters';

type Side = 'expense' | 'income';
const SIDES: readonly Side[] = ['expense', 'income'];

const INVESTMENT: BudgetGroup = { value: 'investment', icon: '📈', categories: ['Investment Purchase'] };

/**
 * The large group a category counts in: the budget's groups. Older and imported
 * names ("Food & Dining", 房租) go by the desktop pie's lists, which are shorter than
 * the budget's own. Investment purchases are no spending group and get their own line.
 */
export const spendingGroup = (category: string): BudgetGroup => {
    const key = getExpenseGroupKey(category);
    if (key === null) return INVESTMENT;
    const value = key === 'other' ? budgetGroupOf(category) : `group:${key}`;
    return BUDGET_GROUPS.find((g) => g.value === value)!;
};

const SOURCE: Record<IncomeSource, { icon: string; label: string }> = {
    work: { icon: '💼', label: 'Work' },
    investment: { icon: '📈', label: 'Investment income' },
    sale: { icon: '💵', label: 'Sale proceeds' },
    other: { icon: '📥', label: 'Other income' },
    loan: { icon: '🏦', label: 'Borrowed' },
    transfer: { icon: '🔁', label: 'Moved in from your wallets' },
    passThrough: { icon: '↩️', label: 'Paid back to you' },
};
/** An income row's source; money paid back is no income of the user's, whatever its category. */
export const sourceOfRow = (tx: Transaction): IncomeSource => incomeSourceOf(isPassThrough(tx) ? PASS_THROUGH_SLICE : tx.category);
export const sourceLabel = (source: IncomeSource, t: TFunction): string => t(`common:review.source.${source}`, SOURCE[source].label);

interface Line {
    key: string;
    icon: string;
    label: string;
    amount: number;
    share: number;
    /** The categories behind the line, largest first. */
    parts: [string, number][];
    /** What a tap filters the list to; none for money paid back, which no category names. */
    filter: string[];
}

interface MonthMoneyCardProps {
    /** The month in full; transfers between wallets are left out here. */
    rows: Transaction[];
    /** The list's type and category filters. */
    type: string;
    selected: string[];
    /** Narrow the list to these categories of one side; none clears the filter. */
    onPick: (side: Side, categories: string[]) => void;
}

/**
 * Where the month's money went and, one swipe on, where it came from. Spending goes
 * by the budget's groups, income by its source as on /review.
 */
export function MonthMoneyCard({ rows, type, selected, onPick }: MonthMoneyCardProps) {
    const { t } = useTranslation(['transactions', 'common']);
    const { isValueVisible } = usePrivacy();
    const scroller = useRef<HTMLDivElement>(null);
    const [side, setSide] = useState<Side>('expense');

    const lines = useMemo(() => {
        const read = (of: Side): Line[] => {
            const byCategory = new Map<string, number>();
            for (const tx of rows) {
                if (tx.type !== of || isWalletTransfer(tx)) continue;
                const name = of === 'income' && isPassThrough(tx) ? PASS_THROUGH_SLICE : tx.category;
                byCategory.set(name, (byCategory.get(name) ?? 0) + toTWD(tx.amount || 0, tx.currency || 'TWD'));
            }
            const total = [...byCategory.values()].reduce((sum, amount) => sum + amount, 0);
            const found = new Map<string, Line>();
            for (const part of [...byCategory.entries()].sort((a, b) => b[1] - a[1])) {
                const line = of === 'expense' ? spendingLine(part[0], t) : incomeLine(part[0], t);
                const seen = found.get(line.key) ?? { ...line, amount: 0, share: 0, parts: [] };
                seen.amount += part[1];
                seen.parts.push(part);
                found.set(line.key, seen);
            }
            return [...found.values()]
                .sort((a, b) => b.amount - a.amount)
                .map((line) => ({
                    ...line,
                    share: total > 0 ? (line.amount / total) * 100 : 0,
                    // The income categories found join the form's own; a group's stand alone.
                    filter: of === 'expense' ? line.filter
                        : [...new Set([...line.filter, ...line.parts.map(([name]) => name)])].filter((name) => name !== PASS_THROUGH_SLICE),
                }));
        };
        return { expense: read('expense'), income: read('income') };
    }, [rows, t]);
    const empty = lines.expense.length === 0 && lines.income.length === 0;

    const show = (next: Side) => {
        const el = scroller.current;
        // Assigned, not scrollTo(): the class decides whether it glides or jumps.
        if (el) el.scrollLeft = SIDES.indexOf(next) * el.clientWidth;
    };
    // The side the list shows: from a link, or from its type buttons.
    useEffect(() => {
        if (!empty && (type === 'income' || type === 'expense')) show(type);
    }, [type, empty]);

    if (empty) {
        // The next month with money mounts a fresh scroller, which starts on spending.
        if (side !== 'expense') setSide('expense');
        return null;
    }

    // Part of a line counts: /review links to one category, and a chip can drop one.
    // Only on the line's own side: Gift and Others name both.
    const isPicked = (of: Side, line: Line) => (of === 'expense' ? type === '' || type === 'expense' : type === 'income')
        && selected.length > 0
        && selected.every((n) => (of === 'expense' ? spendingGroup(n).value : incomeSourceOf(n)) === line.key);

    return (
        <section data-tour="tx-m-categories" className="rounded-3xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-sm p-5">
            <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold tracking-wide text-gray-500 dark:text-gray-400">
                    {side === 'expense' ? t('transactions:mobile.whereItWent', 'Where it went') : t('common:review.whereItCameFrom', 'Where it came from')}
                </p>
                <div role="group" aria-label={t('common:review.sideSwitch', 'Spending or income')} className="flex gap-1 p-1 rounded-full bg-gray-100 dark:bg-gray-900/70">
                    {SIDES.map((value) => (
                        <button key={value} type="button" aria-pressed={side === value} onClick={() => show(value)}
                            className={cn('min-h-[44px] px-4 rounded-full text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400',
                                side === value ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm' : 'text-gray-600 dark:text-gray-300')}>
                            {value === 'expense' ? t('common:review.expenses', 'Spending') : t('common:review.income', 'Income')}
                        </button>
                    ))}
                </div>
            </div>
            <div ref={scroller}
                onScroll={(e) => setSide(e.currentTarget.scrollLeft > e.currentTarget.clientWidth / 2 ? 'income' : 'expense')}
                className="mt-2 -mx-5 flex items-start overflow-x-auto overflow-y-hidden overscroll-x-contain snap-x snap-mandatory scrollbar-hide motion-safe:scroll-smooth">
                {SIDES.map((of) => (
                    // The side out of view takes no height (the card fits what it shows) and no focus.
                    <div key={of} inert={side !== of} className={cn('w-full shrink-0 snap-start snap-always px-3', side !== of && 'h-0')}>
                        {lines[of].length === 0 && (
                            <p className="px-2 py-3 text-sm text-gray-600 dark:text-gray-400">
                                {of === 'expense' ? t('common:review.noSpending', 'No spending recorded in this month.') : t('common:review.noIncome', 'No income recorded in this month.')}
                            </p>
                        )}
                        <ul>
                            {lines[of].map((line) => {
                                const active = isPicked(of, line);
                                return (
                                    <li key={line.key}>
                                        <button type="button" aria-pressed={active} disabled={line.filter.length === 0} onClick={() => onPick(of, active ? [] : line.filter)}
                                            className={cn('w-full min-h-[44px] px-2 py-2 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-400',
                                                active ? 'bg-primary-50 dark:bg-primary-900/30' : 'active:bg-gray-50 dark:active:bg-gray-700/40')}>
                                            <span className="flex items-center justify-between gap-2">
                                                <span className="flex items-center gap-2 min-w-0">
                                                    <span aria-hidden="true">{line.icon}</span>
                                                    <span className="text-sm font-semibold text-gray-800 dark:text-gray-100 truncate">{line.label}</span>
                                                </span>
                                                <span className="text-sm font-bold tabular-nums text-gray-900 dark:text-white whitespace-nowrap">
                                                    {isValueVisible ? formatTWD(line.amount) : '•••'}
                                                    <span className="ml-1.5 text-xs font-medium text-gray-500 dark:text-gray-400">{line.share.toFixed(0)}%</span>
                                                </span>
                                            </span>
                                            {(line.parts.length > 1 || (of === 'expense' && line.parts[0][0] !== line.filter[0])) && (
                                                <span className="mt-0.5 block text-xs text-gray-600 dark:text-gray-400 tabular-nums">
                                                    {line.parts.map(([name, amount]) =>
                                                        `${categoryLabel(name, t)} ${isValueVisible ? formatTWD(amount) : '•••'}`,
                                                    ).join(' · ')}
                                                </span>
                                            )}
                                            <span className="mt-1.5 block h-1.5 rounded-full bg-gray-100 dark:bg-gray-700 overflow-hidden">
                                                <span className={cn('block h-full rounded-full', of === 'expense' ? 'bg-error-400' : 'bg-prosperity-500')}
                                                    style={{ width: `${Math.max(2, Math.min(100, line.share))}%` }} />
                                            </span>
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    </div>
                ))}
            </div>
        </section>
    );
}

const spendingLine = (category: string, t: TFunction) => {
    const group = spendingGroup(category);
    return {
        key: group.value,
        icon: group.icon,
        label: group === INVESTMENT ? t('transactions:filters.group.investment', 'Investment') : followsLabel(group.value, t),
        filter: group.categories,
    };
};

const incomeLine = (category: string, t: TFunction) => {
    const source = incomeSourceOf(category);
    return {
        key: source,
        icon: SOURCE[source].icon,
        label: sourceLabel(source, t),
        filter: CATEGORIES.income.map((c) => c.value).filter((name) => incomeSourceOf(name) === source),
    };
};
