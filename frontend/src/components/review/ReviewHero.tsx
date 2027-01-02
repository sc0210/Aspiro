'use client';

import { useTranslation } from 'react-i18next';
import { ArrowsRightLeftIcon, ArrowTrendingUpIcon, ArrowTrendingDownIcon } from '@heroicons/react/24/outline';
import { Card } from '@/components/ui/Card';
import { usePrivacy } from '@/contexts/PrivacyContext';
import { formatTWD } from '@/utils/formatters';
import { cn } from '@/utils/cn';
import { monthLabel, shiftMonth } from '@/lib/review';
import type { MonthReview, Verdict } from '@/lib/review';
import { ChangeChip } from './ChangeChip';

/**
 * The one figure the month is about: what was left after living on it.
 *
 * Kept, not income and not spending — either alone can be read as a good month
 * and a bad one. Kept is measured on the user's own money (`MonthReview.kept`):
 * income below also counts sales, loans and money from family, and holdings
 * bought have a bar of their own, since a stock purchase is not a month that
 * overspent. The verdict sentence above it
 * and the colour of the number come from the same `verdict`, so the words and
 * the colour cannot say different things.
 */
interface ReviewHeroProps {
    review: MonthReview;
}

const TONE: Record<Verdict, string> = {
    over: 'text-error-700 dark:text-error-400',
    tight: 'text-amber-700 dark:text-amber-400',
    steady: 'text-prosperity-700 dark:text-prosperity-400',
    strong: 'text-prosperity-700 dark:text-prosperity-400',
};

const VERDICT_FALLBACK: Record<Verdict, string> = {
    over: 'You spent more than you earned.',
    tight: 'A tight month — most of what came in went out again.',
    steady: 'A steady month.',
    strong: 'A strong month.',
};

// A month still running is judged "so far": salary lands early and spending
// accrues, so a full-month verdict ("A strong month") on the 19th read as
// final while the projected spend was well above last month.
const VERDICT_SO_FAR_FALLBACK: Record<Verdict, string> = {
    over: "So far this month you've spent more than you've earned.",
    tight: 'So far, a tight month.',
    steady: "So far, more came in than went out — the month isn't over yet.",
    strong: "So far, more came in than went out — the month isn't over yet.",
};

export function ReviewHero({ review }: ReviewHeroProps) {
    const { t, i18n } = useTranslation('common');
    const { maskValue } = usePrivacy();

    const { income, livingExpenses, principal, invested, passedThrough, kept, savingsRate, verdict } = review;
    const partial = review.range.partial;
    // Not green for a month in progress: it is not a result yet.
    const tone = partial && verdict !== 'over' ? 'text-gray-900 dark:text-white' : TONE[verdict];
    const saved = kept >= 0;
    // Kept is not simply the first two bars' difference: say what it counts when it isn't.
    const ownDiffers = review.ownIncome !== income;
    // The bars share one scale, so their lengths are comparable to each other
    // rather than each filling its own row.
    const scale = Math.max(income, livingExpenses, principal, invested, passedThrough, 1);

    return (
        <Card accent="primary" padding="none">
            <div className="p-5 sm:p-6">
                <p className="text-sm text-gray-500 dark:text-gray-400">
                    {partial
                        ? t(`review.verdictSoFar.${verdict}`, VERDICT_SO_FAR_FALLBACK[verdict])
                        : t(`review.verdict.${verdict}`, VERDICT_FALLBACK[verdict])}
                </p>

                <div className="mt-2 flex flex-wrap items-end gap-x-4 gap-y-2">
                    <p className={cn('text-3xl sm:text-4xl font-bold tracking-tight', tone)}>
                        {maskValue(formatTWD(Math.abs(kept)))}
                    </p>
                    <div className="pb-1 flex items-center gap-2">
                        <span className="text-sm text-gray-500 dark:text-gray-400">
                            {saved
                                ? t('review.kept', 'kept')
                                : t('review.overspent', 'more than your own income')}
                        </span>
                        <ChangeChip
                            change={review.keptChange}
                            moreIsBetter
                            unavailable={!review.hasPrevious}
                        />
                    </div>
                </div>

                {/* A negative rate ("-2283% kept") says nothing the overspent headline doesn't. */}
                {!(savingsRate !== undefined && savingsRate < 0) && <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                    {savingsRate === undefined
                        ? income > 0
                            ? t('review.noIncomeEarned', 'No income of your own this month')
                            : t('review.noIncomeRecorded', 'No income recorded this month')
                        : t('review.savingsRate', '{{rate}}% of your own income kept', {
                              rate: savingsRate.toFixed(0),
                          })}
                </p>}

                <div className="mt-5 space-y-4">
                    <Flow
                        label={t('review.income', 'Income')}
                        amount={income}
                        width={(income / scale) * 100}
                        change={review.incomeChange}
                        moreIsBetter
                        hasPrevious={review.hasPrevious}
                        kind="in"
                    />
                    <Flow
                        label={t('review.livingCosts', 'Living costs')}
                        amount={livingExpenses}
                        width={(livingExpenses / scale) * 100}
                        change={review.livingExpensesChange}
                        moreIsBetter={false}
                        hasPrevious={review.hasPrevious}
                        kind="out"
                    />
                    {principal > 0 && (
                        <Flow
                            label={t('review.principal', 'Loan repaid')}
                            amount={principal}
                            width={(principal / scale) * 100}
                            change={review.principalChange}
                            hasPrevious={review.hasPrevious}
                            kind="moved"
                        />
                    )}
                    {invested > 0 && (
                        <Flow
                            label={t('review.invested', 'Investments bought')}
                            amount={invested}
                            width={(invested / scale) * 100}
                            change={review.investedChange}
                            hasPrevious={review.hasPrevious}
                            kind="moved"
                        />
                    )}
                    {passedThrough > 0 && (
                        <Flow
                            label={t('transactions:passThrough.badge', 'Not mine')}
                            amount={passedThrough}
                            width={(passedThrough / scale) * 100}
                            change={review.passedThroughChange}
                            hasPrevious={review.hasPrevious}
                            kind="moved"
                        />
                    )}
                </div>

                {ownDiffers && (
                    <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">
                        {t(
                            'review.ownMoneyNote',
                            'Income includes investment sales, loans, family help, gifts, refunds and money that wasn\'t yours. Kept is {{earned}} from work and investments less {{living}} of living costs.',
                            {
                                earned: maskValue(formatTWD(review.ownIncome)),
                                living: maskValue(formatTWD(review.livingExpenses)),
                            },
                        )}
                    </p>
                )}

                {principal > 0 && <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">{t('review.principalNote', 'The loan you repaid is part of what you kept: you owe that much less.')}</p>}

                {review.hasPrevious && (
                    <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">
                        {t('review.comparedWith', 'Changes are against {{month}}, the whole month', {
                            month: monthLabel(shiftMonth(review.range.key, -1), i18n.language),
                        })}
                    </p>
                )}

                <p className="mt-4 text-xs text-gray-500 dark:text-gray-400">
                    {t('review.perDay', 'Living costs {{amount}} a day · {{count}} transactions in all', {
                        amount: maskValue(formatTWD(review.perDay)),
                        count: review.transactionCount,
                    })}
                </p>
            </div>
        </Card>
    );
}

interface FlowProps {
    label: string;
    amount: number;
    width: number;
    change: MonthReview['incomeChange'];
    /** Left out for `moved`, where neither way is good news. */
    moreIsBetter?: boolean;
    hasPrevious: boolean;
    kind: keyof typeof FLOW;
}

const FLOW = {
    in: { Icon: ArrowTrendingUpIcon, icon: 'text-prosperity-700 dark:text-prosperity-500', bar: 'bg-prosperity-500' },
    out: { Icon: ArrowTrendingDownIcon, icon: 'text-error-700 dark:text-error-500', bar: 'bg-error-500' },
    moved: { Icon: ArrowsRightLeftIcon, icon: 'text-indigo-700 dark:text-indigo-400', bar: 'bg-indigo-500' },
};

function Flow({ label, amount, width, change, moreIsBetter, hasPrevious, kind }: FlowProps) {
    const { maskValue } = usePrivacy();
    const { Icon, icon, bar } = FLOW[kind];

    return (
        <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                    <Icon className={cn('w-4 h-4 flex-shrink-0', icon)} aria-hidden="true" />
                    <span className="text-sm text-gray-600 dark:text-gray-300 whitespace-nowrap">{label}</span>
                    <ChangeChip
                        change={change}
                        moreIsBetter={moreIsBetter ?? false}
                        neutral={moreIsBetter === undefined}
                        unavailable={!hasPrevious}
                    />
                </div>
                <span className="text-sm font-semibold text-gray-900 dark:text-white whitespace-nowrap">
                    {maskValue(formatTWD(amount))}
                </span>
            </div>
            <div className="h-1.5 bg-gray-100 dark:bg-gray-700 rounded-full overflow-hidden">
                <div
                    className={cn('h-full rounded-full', bar)}
                    style={{ width: `${Math.max(0, Math.min(100, width))}%` }}
                />
            </div>
        </div>
    );
}
