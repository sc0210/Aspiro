'use client';

import { useTranslation } from 'react-i18next';
import { ArrowTrendingUpIcon } from '@heroicons/react/24/outline';
import { usePrivacy } from '@/contexts/PrivacyContext';
import { formatTWDCompact } from '@/utils/formatters';
import { cn } from '@/utils/cn';
import type { DebtAggregate, InterestToDate, SpreadResult } from '@/lib/lifecycle';
import { Card } from '@/components/ui/Card';

/** One loan that money was invested from, and how that turned out. In TWD. */
export interface LoanResultRow {
    id: string;
    name: string;
    /** YYYY-MM: loans often share a name. */
    since: string;
    symbols: string[];
    invested: number;
    gain: number;
    cost: number;
    net: number;
}

interface Props {
    spread: SpreadResult;
    debt: DebtAggregate;
    interest: InterestToDate;
    /** Annual return assumed for the years ahead, in percent. */
    expectedReturnPct: number;
    /** What each loan has really made so far; empty when nothing was bought with one. */
    results?: LoanResultRow[];
    resultsFailed?: boolean;
}

/**
 * Is the borrowing paying for itself?
 *
 * First what has happened: each loan's purchases against its interest and fees.
 * Then the years ahead, at the page's own assumed return: judged on the
 * portfolio's past, it once answered yes while the borrowed money was losing.
 */
export function SpreadPanel({ spread, debt, interest, expectedReturnPct, results = [], resultsFailed = false }: Props) {
    const { t } = useTranslation('common');
    const { isValueVisible } = usePrivacy();

    return (
        <Card padding="md">
            <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-300 flex items-center gap-1.5">
                <ArrowTrendingUpIcon className="w-4 h-4 text-prosperity-700 dark:text-prosperity-500" />
                {t('lifecycle.spread.title', 'Is the leverage paying for itself?')}
            </h3>
            {results.length > 0 ? (
                <>
                    <LoanResults rows={results} />
                    <h4 className="mt-5 mb-3 text-sm font-semibold text-gray-700 dark:text-gray-300">{t('lifecycle.spread.longRun', 'In the years ahead')}</h4>
                </>
            ) : (
                <p className="text-sm text-gray-500 dark:text-gray-400 mt-1 mb-4">
                    {t('lifecycle.spread.subtitle', 'The rate your loans charge against the return you expect.')}
                </p>
            )}
            {resultsFailed && (
                <p role="alert" className="mb-3 text-sm text-error-700 dark:text-error-400">
                    {t('lifecycle.spread.resultsFailed', 'Could not load the result of each loan. Refresh to try again.')}
                </p>
            )}

            <div className="grid grid-cols-3 gap-2 mb-4">
                <Metric
                    label={t('lifecycle.glide.return', 'Expected annual return')}
                    value={`${expectedReturnPct.toFixed(1)}%`}
                    tone="good"
                />
                <Metric
                    label={t('lifecycle.spread.cost', 'Blended APR')}
                    value={`${debt.blendedRatePct.toFixed(2)}%`}
                    tone="bad"
                />
                <Metric
                    label={t('lifecycle.spread.net', 'Spread')}
                    value={`${spread.spreadPct >= 0 ? '+' : '−'}${Math.abs(spread.spreadPct).toFixed(1)}%`}
                    tone={spread.spreadPct >= 0 ? 'good' : 'bad'}
                    emphasise
                />
            </div>

            {debt.balance > 0 && (
                <p className="text-xs text-gray-600 dark:text-gray-300 leading-relaxed">
                    {t(spread.annualCarry >= 0 ? 'lifecycle.spread.positive' : 'lifecycle.spread.negative', {
                        rate: expectedReturnPct,
                        invested: isValueVisible ? formatTWDCompact(spread.investedBalance) : '•••',
                        debt: isValueVisible ? formatTWDCompact(debt.balance) : '•••',
                        carry: isValueVisible ? formatTWDCompact(Math.abs(spread.annualCarry)) : '•••',
                    })}
                </p>
            )}

            {/* What it has cost so far. */}
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2">
                {/* The table above has it from the payments themselves. */}
                {results.length === 0 && <div className="rounded-xl border border-gray-200 dark:border-gray-700 p-3">
                    <p className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
                        {t('lifecycle.spread.paidLabel', 'Interest paid so far')}
                    </p>
                    <p className="text-lg font-bold tabular-nums text-error-700 dark:text-error-400 mt-0.5">
                        {isValueVisible ? formatTWDCompact(interest.paid) : '•••'}
                    </p>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                        {t('lifecycle.spread.onSchedule', 'on the contractual schedule')}
                    </p>
                </div>}
                <div className="rounded-xl border border-gray-200 dark:border-gray-700 p-3">
                    <p className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
                        {t('lifecycle.spread.remainingLabel', 'Interest still ahead')}
                    </p>
                    <p className="text-lg font-bold tabular-nums text-gray-800 dark:text-gray-100 mt-0.5">
                        {isValueVisible ? formatTWDCompact(interest.remaining) : '•••'}
                    </p>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                        {t('lifecycle.spread.ifRunToTerm', 'if the loans run to term')}
                    </p>
                </div>
            </div>
        </Card>
    );
}

function LoanResults({ rows }: { rows: LoanResultRow[] }) {
    const { t } = useTranslation('common');
    const { isValueVisible } = usePrivacy();
    const sum = (key: 'invested' | 'gain' | 'cost' | 'net') => rows.reduce((total, row) => total + row[key], 0);
    const total = { invested: sum('invested'), gain: sum('gain'), cost: sum('cost'), net: sum('net') };
    const money = (value: number) => isValueVisible ? formatTWDCompact(value) : '•••';
    const signed = (value: number) => isValueVisible ? `${value < 0 ? '−' : '+'}${formatTWDCompact(Math.abs(value))}` : '•••';
    const tone = (value: number) => !isValueVisible ? '' : value < 0 ? 'text-error-700 dark:text-error-400' : 'text-prosperity-700 dark:text-prosperity-400';
    const figures = (row: typeof total) => (
        <>
            <td className="py-2 pl-3 text-right">{money(row.invested)}</td>
            <td className={cn('py-2 pl-3 text-right', tone(row.gain))}>{signed(row.gain)}</td>
            <td className="py-2 pl-3 text-right">{signed(-row.cost)}</td>
            <td className={cn('py-2 pl-3 text-right font-semibold', tone(row.net))}>{signed(row.net)}</td>
        </>
    );
    return (
        <div className="mt-3">
            <p className="text-sm text-gray-700 dark:text-gray-300">
                {t('lifecycle.spread.soFar', 'So far')}
                <span className={cn('ml-2 text-xl font-bold tabular-nums', tone(total.net))}>{signed(total.net)}</span>
            </p>
            <div className="mt-2 overflow-x-auto">
                <table className="w-full text-sm tabular-nums text-gray-700 dark:text-gray-300">
                    <thead>
                        <tr className="text-xs text-gray-500 dark:text-gray-400">
                            <th scope="col" className="py-1 text-left font-medium">{t('lifecycle.spread.colLoan', 'Loan')}</th>
                            <th scope="col" className="py-1 pl-3 text-right font-medium">{t('lifecycle.spread.colBought', 'Bought')}</th>
                            <th scope="col" className="py-1 pl-3 text-right font-medium">{t('lifecycle.spread.colGain', 'Price change')}</th>
                            <th scope="col" className="py-1 pl-3 text-right font-medium">{t('lifecycle.spread.colCost', 'Interest and fees')}</th>
                            <th scope="col" className="py-1 pl-3 text-right font-medium">{t('lifecycle.spread.colNet', 'Result')}</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 border-t border-gray-100 dark:divide-gray-700 dark:border-gray-700">
                        {rows.map((row) => (
                            <tr key={row.id}>
                                <th scope="row" className="py-2 text-left font-normal">
                                    {row.name}
                                    <span className="block text-xs text-gray-500 dark:text-gray-400">{[row.since, ...(row.symbols.length ? row.symbols : [t('lifecycle.spread.noneBought', 'nothing bought within 30 days')])].join(' · ')}</span>
                                </th>
                                {figures(row)}
                            </tr>
                        ))}
                        {rows.length > 1 && (
                            <tr>
                                <th scope="row" className="py-2 text-left font-semibold">{t('lifecycle.spread.total', 'Total')}</th>
                                {figures(total)}
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>
            <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                {t('lifecycle.spread.soFarBasis', 'Counts what you bought within 30 days of each loan being paid out, up to the loan amount. Dividends are not included.')}
            </p>
        </div>
    );
}

function Metric({
    label,
    value,
    tone,
    emphasise = false,
}: {
    label: string;
    value: string;
    tone: 'good' | 'bad';
    emphasise?: boolean;
}) {
    return (
        <div className={cn(
            'rounded-xl border p-3 text-center',
            emphasise ? 'border-gray-300 dark:border-gray-600' : 'border-gray-200 dark:border-gray-700',
        )}>
            <p className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">{label}</p>
            <p className={cn(
                'font-bold tabular-nums mt-0.5',
                emphasise ? 'text-xl' : 'text-lg',
                tone === 'good' && 'text-prosperity-700 dark:text-prosperity-400',
                tone === 'bad' && 'text-error-700 dark:text-error-400',
            )}>
                {value}
            </p>
        </div>
    );
}
