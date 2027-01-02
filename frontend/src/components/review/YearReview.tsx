'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { useTranslation } from 'react-i18next';
import { GroupTable, groupRows } from '@/components/budget/BudgetHistory';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { usePrivacy } from '@/contexts/PrivacyContext';
import { useAppMode } from '@/hooks/useAppMode';
import { useYearPerformance } from '@/hooks/useYearPerformance';
import { useYearReview } from '@/hooks/useYearReview';
import {
    YEAR_METRICS, defaultReviewYear, extremes, isWholeYear, monthlyAverage, running, yearFigures, yearPace, type YearMetric,
} from '@/lib/review';
import { categoryLabel } from '@/lib/transactions/categoryLabel';
import type { YearReport } from '@/services/reportsService';
import { cn } from '@/utils/cn';
import { formatTWD } from '@/utils/formatters';
import { NetWorthBridge, WhereItWent, YearInsights, YearPerformance, yearGroupLabel } from './YearAnalysis';
import { PeriodStepper } from './PeriodStepper';
import { WealthMoveCard } from './WealthMoveCard';

// Recharts loads only where the chart is shown.
const YearPace = dynamic(() => import('./YearPace'), { ssr: false, loading: () => <div className="h-64" /> });

const HEADING = 'text-base font-semibold text-gray-900 dark:text-white';
const MUTED = 'text-sm text-gray-500 dark:text-gray-400';
const sum = (values: number[]) => values.reduce((total, v) => total + v, 0);

/** A calendar year, read the way the budget page reads a month: how far it has come, then each month by group. */
export function YearReview({ viewSwitch, isMobile, initialYear, onOpenMonth }: {
    viewSwitch: ReactNode; isMobile: boolean; initialYear?: number; onOpenMonth?: (monthKey: string) => void;
}) {
    const { t } = useTranslation('common');
    const { isAuthenticated, isDemo, isLoading: authLoading } = useAppMode();
    const router = useRouter();
    const signedOut = !isAuthenticated && !isDemo;
    useEffect(() => {
        if (!authLoading && signedOut) router.replace('/auth/signin');
    }, [authLoading, signedOut, router]);
    const thisYear = new Date().getFullYear();
    const [year, setYear] = useState(() => initialYear ?? defaultReviewYear());
    const { report, previous, isLoading, isError, moves, balances } = useYearReview(year);
    const performance = useYearPerformance(year);
    const empty = !report || (Object.keys(report.spending).length === 0 && Object.keys(report.income).length === 0);

    return (
        <DashboardLayout>
            <div className={cn('mx-auto', isMobile ? 'max-w-md space-y-4 pb-4' : 'max-w-6xl space-y-5 pb-8')}>
                {isMobile ? <PageHeader variant="flat" /> : (
                    <PageHeader title={t('review.pageTitle')} subtitle={t('review.year.pageSubtitle')} accent="primary" />
                )}
                {viewSwitch}
                <PeriodStepper
                    label={t('review.year.label', { year })}
                    previous={{ label: t('review.year.previous'), onClick: () => setYear(year - 1), disabled: !!report && year <= report.firstYear }}
                    next={{ label: t('review.year.next'), onClick: () => setYear(year + 1), disabled: year >= thisYear }}
                >
                    {year === thisYear && <p className="text-xs text-gray-500 dark:text-gray-400">{t('review.year.running')}</p>}
                </PeriodStepper>

                {isLoading || signedOut ? (
                    <div className="flex items-center justify-center py-24"><LoadingSpinner /></div>
                ) : isError ? (
                    <EmptyState icon="⚠️" title={t('review.year.errorTitle')} description={t('review.year.errorBody')} />
                ) : empty ? (
                    <EmptyState icon="📭" title={t('review.year.emptyTitle')} description={t('review.year.emptyBody')} />
                ) : (
                    <>
                        <Progress report={report} previous={previous} />
                        <YearInsights report={report} />
                        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                            {/* Not before the market figure: the lines would change under the reader. */}
                            {!performance.isLoading && <NetWorthBridge report={report} move={moves.netWorth} market={performance.market} />}
                            <YearPerformance own={performance.own} benchmarks={performance.benchmarks} />
                        </div>
                        <WhereItWent report={report} />
                        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
                            <LargeExpenses report={report} className="lg:col-span-2" />
                            <WealthMoveCard {...moves} loading={balances.isLoading} error={balances.isError} period="year" />
                        </div>
                        {!isMobile && <MonthTable report={report} onOpenMonth={onOpenMonth} />}
                    </>
                )}
            </div>
        </DashboardLayout>
    );
}

function useMonthNames(style: 'short' | 'long' = 'short'): string[] {
    const { i18n } = useTranslation('common');
    return Array.from({ length: 12 }, (_, i) =>
        new Date(Date.UTC(2026, i, 1)).toLocaleDateString(i18n?.language || 'en', { month: style, timeZone: 'UTC' }));
}

/** The three totals, each a button that puts its running total on the chart below. */
function Progress({ report, previous }: { report: YearReport; previous: YearReport | null | undefined }) {
    const { t } = useTranslation('common');
    const { isValueVisible, maskValue } = usePrivacy();
    const [metric, setMetric] = useState<YearMetric>('spending');
    const months = useMonthNames();
    const money = (v: number) => maskValue(formatTWD(v));

    const figures = yearFigures(report);
    const last = isWholeYear(previous) ? yearFigures(previous) : null;
    const values = figures[metric];
    const totals = running(values);
    const average = monthlyAverage(values, report);
    const peak = extremes(values, report);
    const earned = sum(figures.earned);
    const other = sum(figures.other);
    // Finished months only: a month a few days old would read as far behind.
    const ahead = last && report.finished > 0
        ? sum(values.slice(0, report.finished)) - sum(last[metric].slice(0, report.finished)) : null;

    return (
        <Card className="space-y-4">
            <div role="group" aria-label={t('review.year.chartOf')} className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {YEAR_METRICS.map((key) => (
                    <button key={key} type="button" aria-pressed={metric === key} onClick={() => setMetric(key)}
                        className={cn(
                            'min-h-[44px] rounded-xl border px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500',
                            'flex items-baseline justify-between gap-2 sm:block',
                            metric === key
                                ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/20'
                                : 'border-gray-200 hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-800',
                        )}>
                        <span className={cn('block', MUTED)}>{t(`review.year.metric.${key}`)}</span>
                        <span className="block text-lg font-bold tabular-nums text-gray-900 dark:text-white sm:text-xl">{money(sum(figures[key]))}</span>
                    </button>
                ))}
            </div>
            <div className="space-y-1 text-sm text-gray-700 dark:text-gray-300">
                <p>
                    {average !== null && t('review.year.average', { amount: money(average) })}
                    {peak && ` ${t('review.year.extremes', {
                        high: months[peak.high], highAmount: money(values[peak.high]), low: months[peak.low], lowAmount: money(values[peak.low]),
                    })}`}
                    {ahead !== null && ` ${t(ahead >= 0 ? 'review.year.moreThanLast' : 'review.year.lessThanLast', {
                        month: months[report.finished - 1], amount: money(Math.abs(ahead)),
                    })}`}
                </p>
                <p className={MUTED}>
                    {metric === 'kept' && earned > 0 && sum(figures.kept) > 0 && `${t('review.year.rate', { rate: Math.round((sum(figures.kept) / earned) * 100) })} `}
                    {other > 0 && metric !== 'spending' && t('review.year.other', { amount: money(other) })}
                </p>
            </div>
            <YearPace now={totals} pace={yearPace(values, report, last?.[metric] ?? null)} months={months} money={money} visible={isValueVisible}
                names={{ now: t('review.year.label', { year: report.year }), pace: last ? t('review.year.label', { year: report.year - 1 }) : t('review.year.evenPace') }} />
        </Card>
    );
}

/** What bent the year: single expenses worth naming, and the month without them. */
function LargeExpenses({ report, className }: { report: YearReport; className?: string }) {
    const { t } = useTranslation(['common', 'transactions']);
    const { maskValue } = usePrivacy();
    const money = (v: number) => maskValue(formatTWD(v));
    const spending = yearFigures(report).spending;
    const lasting = [...spending];
    for (const row of report.large) lasting[Number(row.date.slice(5, 7)) - 1] -= row.amount;
    const average = monthlyAverage(lasting, report);
    return (
        <Card className={cn('space-y-3', className)}>
            <h2 className={HEADING}>{t('common:review.year.large')}</h2>
            {report.large.length === 0 ? <p className={MUTED}>{t('common:review.year.noLarge')}</p> : (
                <>
                    <p className={MUTED}>
                        {t('common:review.year.largeTotal', { amount: money(sum(report.large.map((row) => row.amount))) })}
                        {average !== null && ` ${t('common:review.year.largeWithout', { amount: money(average) })}`}
                    </p>
                    <ul className="divide-y divide-gray-100 dark:divide-gray-700">
                        {report.large.map((row, i) => (
                            <li key={i} className="flex items-baseline gap-3 py-2 text-sm">
                                <span className="w-12 shrink-0 tabular-nums text-gray-500 dark:text-gray-400">{Number(row.date.slice(5, 7))}/{Number(row.date.slice(8, 10))}</span>
                                <span className="min-w-0 flex-1 truncate text-gray-900 dark:text-white">{row.description || categoryLabel(row.category, t)}</span>
                                <span className="font-medium tabular-nums text-gray-900 dark:text-white">{money(row.amount)}</span>
                            </li>
                        ))}
                    </ul>
                </>
            )}
        </Card>
    );
}

function MonthTable({ report, onOpenMonth }: { report: YearReport; onOpenMonth?: (monthKey: string) => void }) {
    const { t } = useTranslation('common');
    const { maskValue } = usePrivacy();
    const months = useMonthNames();
    const { earned, kept } = yearFigures(report);
    const rows = groupRows(report.spending, report.firstMonth - 1, report.finished)
        .map((row) => ({ ...row, label: yearGroupLabel(report, row.value, t) }));
    if (rows.length === 0) return null;
    return (
        <Card className="space-y-3">
            <div>
                <h2 className={HEADING}>{t('review.year.table')}</h2>
                <p className={MUTED}>{t('review.year.tableHint')}{onOpenMonth && ` ${t('review.year.tableOpen')}`}</p>
            </div>
            <div className="overflow-x-auto">
                <GroupTable rows={rows} heads={months.slice(0, report.elapsed)} averaged={[report.firstMonth - 1, report.finished]} withTotal
                    below={[
                        { label: t('review.year.metric.earned'), values: earned }, { label: t('review.year.metric.kept'), values: kept },
                        ...(report.principal.some((v) => v > 0) ? [{ label: t('review.principal'), values: report.principal }] : []),
                        ...(report.invested.some((v) => v > 0) ? [{ label: t('review.invested'), values: report.invested }] : []),
                    ]}
                    onHead={onOpenMonth && ((i) => onOpenMonth(`${report.year}-${String(i + 1).padStart(2, '0')}`))}
                    money={(v) => (Math.round(v) === 0 ? '–' : maskValue(Math.round(v).toLocaleString()))} />
            </div>
        </Card>
    );
}
