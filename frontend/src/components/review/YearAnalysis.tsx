'use client';

import Link from 'next/link';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Card } from '@/components/ui/Card';
import { usePrivacy } from '@/contexts/PrivacyContext';
import { useAccessTier } from '@/hooks/useAccessTier';
import { BUDGET_GROUPS, followsLabel } from '@/lib/budget/groups';
import { groupShares, netWorthBridge, yearInsights, type WealthMove, type YearInsight } from '@/lib/review';
import type { YearReport } from '@/services/reportsService';
import { cn } from '@/utils/cn';
import { formatTWD } from '@/utils/formatters';

const HEADING = 'text-base font-semibold text-gray-900 dark:text-white';
const MUTED = 'text-sm text-gray-500 dark:text-gray-400';

/** With payments linked to a loan, the loan group holds what is left of them: the principal is saved, not spent. */
export const yearGroupLabel = (report: YearReport, group: string, t: TFunction) =>
    group === 'group:loan' && report.principal.some((v) => v > 0) ? t('common:review.loanCost') : followsLabel(group, t);

function useMoney() {
    const { maskValue } = usePrivacy();
    const money = (v: number) => maskValue(formatTWD(v));
    return { money, signed: (v: number) => maskValue(`${v > 0 ? '+' : ''}${formatTWD(v)}`) };
}

/** A label, a bar and a figure; bars in one list share a scale. */
function BarRow({ label, value, width, tone, note }: { label: string; value: string; width: number; tone: string; note?: string }) {
    return (
        <li className="space-y-1">
            <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate text-gray-700 dark:text-gray-300">{label}</span>
                <span className="shrink-0 font-semibold tabular-nums text-gray-900 dark:text-white">{value}</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700" aria-hidden="true">
                <div className={cn('h-full rounded-full', tone)} style={{ width: `${Math.min(100, Math.max(width, 1))}%` }} />
            </div>
            {note && <p className="text-xs text-gray-500 dark:text-gray-400">{note}</p>}
        </li>
    );
}

/** What the year's change in net worth is made of. */
export function NetWorthBridge({ report, move, market }: { report: YearReport; move: WealthMove | undefined; market: number | null }) {
    const { t } = useTranslation('common');
    const { money, signed } = useMoney();
    // A ledger that starts partway through cannot explain a whole year's change.
    if (!move || (report.firstYear === report.year && report.firstMonth > 1)) return null;
    const lines = netWorthBridge(report, move.change, market);
    const scale = Math.max(...lines.map((line) => Math.abs(line.amount)), 1);
    return (
        <Card className="space-y-4">
            <div>
                <h2 className={HEADING}>{t('review.year.bridge.title')}</h2>
                <p className={MUTED}>{t('review.year.bridge.summary', { open: money(move.open), close: money(move.close), change: signed(move.change) })}</p>
            </div>
            <ul className="space-y-3">
                {lines.map(({ key, amount }) => (
                    <BarRow key={key} label={t(key === 'rest' && market === null ? 'review.year.bridge.marketAndRest' : `review.year.bridge.${key}`)}
                        value={signed(amount)} width={(Math.abs(amount) / scale) * 100}
                        tone={amount < 0 ? 'bg-error-500' : key === 'other' || key === 'rest' ? 'bg-gray-400 dark:bg-gray-500' : 'bg-primary-500'} />
                ))}
            </ul>
        </Card>
    );
}

/** The portfolio's return beside what the same year gave the two funds most would hold instead. */
export function YearPerformance({ own, benchmarks }: {
    own: { percent: number } | null; benchmarks: { symbol: string; percent: number }[];
}) {
    const { t } = useTranslation(['common', 'portfolio']);
    if (!own) return null;
    const rows = [{ symbol: '', percent: own.percent }, ...benchmarks];
    const scale = Math.max(...rows.map((row) => Math.abs(row.percent)), 1);
    return (
        <Card className="space-y-4">
            <div>
                <h2 className={HEADING}>{t('common:review.year.performance.title')}</h2>
                <p className={MUTED}>{t('common:review.year.performance.hint')}</p>
            </div>
            <ul className="space-y-3">
                {rows.map(({ symbol, percent }) => (
                    <BarRow key={symbol} label={symbol || t('portfolio:trend.seriesMyPortfolio')} value={`${percent >= 0 ? '+' : ''}${percent.toFixed(1)}%`}
                        width={(Math.abs(percent) / scale) * 100} tone={symbol ? 'bg-gray-400 dark:bg-gray-500' : 'bg-primary-500'} />
                ))}
            </ul>
            <Link href="/portfolio/trend" className="inline-block rounded text-sm font-medium text-primary-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:text-primary-400">
                {t('common:review.year.performance.link')} →
            </Link>
        </Card>
    );
}

/** Each group's share of the year, and how its month changed between the halves. */
export function WhereItWent({ report }: { report: YearReport }) {
    const { t } = useTranslation(['common', 'transactions']);
    const { money, signed } = useMoney();
    const rows = groupShares(report);
    if (rows.length === 0) return null;
    return (
        <Card className="space-y-4">
            <h2 className={HEADING}>{t('common:review.whereItWent')}</h2>
            <ul className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
                {rows.map((row) => (
                    <BarRow key={row.group} width={(row.share / rows[0].share) * 100} tone="bg-primary-500"
                        label={`${BUDGET_GROUPS.find((g) => g.value === row.group)?.icon ?? ''} ${yearGroupLabel(report, row.group, t)}`}
                        value={`${money(row.amount)} · ${Math.round(row.share)}%`}
                        note={row.drift !== null && Math.abs(row.drift) >= 500 ? t('common:review.year.drift', { amount: signed(Math.round(row.drift)) }) : undefined} />
                ))}
            </ul>
        </Card>
    );
}

const TONE = {
    warn: { dot: 'bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300', icon: '!' },
    good: { dot: 'bg-prosperity-100 dark:bg-prosperity-900/30 text-prosperity-700 dark:text-prosperity-300', icon: '✓' },
    info: { dot: 'bg-sky-100 dark:bg-sky-900/30 text-sky-700 dark:text-sky-300', icon: 'i' },
};

/** The year in a few sentences, each with somewhere to act on it. */
export function YearInsights({ report }: { report: YearReport }) {
    const { t } = useTranslation(['common', 'transactions']);
    const { money, signed } = useMoney();
    const { isPremium } = useAccessTier();
    const items = yearInsights(report);
    if (items.length === 0) return null;

    const sentence = (item: YearInsight): { text: string; href?: string; go?: string } => {
        const say = (values: Record<string, unknown>) => t(`common:review.year.insight.${item.kind}`, values);
        switch (item.kind) {
            case 'halves': return {
                text: `${say({ first: money(item.first), second: money(item.second) })} ${item.movers.length > 0
                    ? t('common:review.year.insight.movers', { groups: item.movers.map((g) => `${yearGroupLabel(report, g.group, t)} ${signed(Math.round(g.drift ?? 0))}`).join(t('common:budget.and')) }) : ''}`,
            };
            // Loans are a premium page.
            case 'loans': return { text: say({ share: Math.round(item.share) }), ...(isPremium ? { href: '/loans', go: 'navigation.loans' } : {}) };
            case 'saveMore': return { text: say({ rate: Math.round(item.rate), monthly: money(item.monthly) }), href: '/budget', go: 'navigation.budget' };
            case 'saved': return { text: say({ rate: Math.round(item.rate) }) };
            case 'overspent': return { text: say({ amount: money(item.amount) }), href: '/budget', go: 'navigation.budget' };
            case 'large': return { text: say({ amount: money(item.amount), share: Math.round(item.share), monthly: money(item.monthly) }), href: '/budget', go: 'navigation.budget' };
            case 'habit': return { text: say({ entries: item.entries.toLocaleString(), days: item.days }) };
        }
    };
    return (
        <Card as="section">
            <h2 className={HEADING}>{t('common:review.year.insight.title')}</h2>
            <ul className="mt-3 space-y-3">
                {items.map((item) => {
                    const { text, href, go } = sentence(item);
                    return (
                        <li key={item.kind} className="flex gap-3">
                            <span aria-hidden="true" className={cn('mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold', TONE[item.tone].dot)}>{TONE[item.tone].icon}</span>
                            <p className="text-sm leading-relaxed text-gray-700 dark:text-gray-300">
                                {text}
                                {href && go && (
                                    <>{' '}<Link href={href} className="rounded font-medium text-primary-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:text-primary-400">{t(`common:${go}`)} →</Link></>
                                )}
                            </p>
                        </li>
                    );
                })}
            </ul>
        </Card>
    );
}
