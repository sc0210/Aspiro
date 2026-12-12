'use client';

import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '@/components/ui/Card';
import { usePrivacy } from '@/contexts/PrivacyContext';
import { useYearOfMonths } from '@/hooks/useYearOfMonths';
import type { Goal } from '@/hooks/useGoals';
import { goalProgressAmount } from '@/lib/goals/goalMoney';
import { planGoals, savingPace, type PlannedGoal } from '@/lib/goals/goalPlan';
import { formatCashAmount } from '@/utils/formatters';

const STATUS_STYLE: Record<PlannedGoal['status'], string> = {
    done: 'bg-prosperity-100 text-prosperity-800 dark:bg-prosperity-900/30 dark:text-prosperity-300',
    onTrack: 'bg-prosperity-100 text-prosperity-800 dark:bg-prosperity-900/30 dark:text-prosperity-300',
    late: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300',
    noDate: 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300',
    stalled: 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400',
};

/**
 * When each active goal is reached at the pace the user really saves, funded
 * one at a time in priority order, with a what-if for saving more. Pass the
 * active goals without the portfolio-credited retirement goal: that one grows
 * with the market, not with monthly saving.
 */
export function GoalPlanCard({ goals, compact = false }: { goals: Goal[]; compact?: boolean }) {
    const { t, i18n } = useTranslation('goals');
    const { isValueVisible } = usePrivacy();
    const sliderId = useId();
    const { data: trends, isLoading, isError } = useYearOfMonths();
    const [extra, setExtra] = useState(0);

    const pace = useMemo(() => savingPace(trends), [trends]);
    // shortcut: TWD goals only (the monthly totals are TWD); convert if non-TWD goals appear.
    const inputs = useMemo(() => goals
        .filter((g) => !g.currency || g.currency === 'TWD')
        .map((g) => ({
            id: g.id, title: g.title, priority: g.priority, targetDate: g.targetDate,
            remaining: Math.max(0, Number(g.targetAmount) - goalProgressAmount(g)),
        })), [goals]);
    const monthly = (pace.monthly ?? 0) + extra;
    const plan = useMemo(() => planGoals(inputs, monthly), [inputs, monthly]);

    if (inputs.length === 0 || isError) return null;

    const money = (v: number) => (isValueVisible ? formatCashAmount(Math.round(Math.abs(v)), 'TWD') : '••••');
    const monthFmt = new Intl.DateTimeFormat(i18n.language, { year: 'numeric', month: 'short' });
    const etaLabel = (eta: string) => {
        const [y, m] = eta.split('-').map(Number);
        return monthFmt.format(new Date(y, m - 1, 1));
    };
    const gap = plan.requiredMonthly !== null ? plan.requiredMonthly - (pace.monthly ?? 0) : 0;
    const sliderMax = Math.min(500_000, Math.max(50_000, Math.ceil(gap / 10_000) * 10_000));

    return (
        <Card padding="none" clip>
            <section aria-labelledby={`${sliderId}-title`} className={compact ? 'p-4 space-y-3' : 'p-5 space-y-4'}>
                <div className="flex flex-wrap items-center gap-2">
                    <span aria-hidden="true">🧭</span>
                    <h2 id={`${sliderId}-title`} className="text-base font-semibold text-gray-900 dark:text-white">{t('plan.title')}</h2>
                    {pace.streak >= 2 && (
                        <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-prosperity-100 text-prosperity-800 dark:bg-prosperity-900/30 dark:text-prosperity-300">
                            🔥 {t('plan.streak', { count: pace.streak })}
                        </span>
                    )}
                    {pace.bestRecent && (
                        <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-primary-100 text-primary-800 dark:bg-primary-900/30 dark:text-primary-300">
                            ⭐ {t('plan.bestMonth')}
                        </span>
                    )}
                </div>

                <p className="text-sm text-gray-600 dark:text-gray-300">
                    {isLoading ? t('plan.loading')
                        : pace.monthly === null ? t('plan.noHistory')
                        : pace.monthly > 0 ? t('plan.paceSaving', { amount: money(pace.monthly), count: pace.months })
                        : pace.monthly === 0 ? t('plan.paceEven', { count: pace.months })
                        : t('plan.paceShort', { amount: money(pace.monthly), count: pace.months })}
                    {/* A typical month can hide that the latest one went the other way: say so. */}
                    {!isLoading && pace.monthly !== null && pace.monthly > 0 && pace.lastMonth !== null && pace.lastMonth < 0 && (
                        <> <span className="text-amber-700 dark:text-amber-400">{t('plan.lastMonthShort', { amount: money(pace.lastMonth) })}</span></>
                    )}
                </p>

                {!isLoading && (<>
                <ol className="space-y-2">
                    {plan.goals.map((g, i) => (
                        <li key={g.id} className="flex items-center gap-3">
                            <span className="grid place-items-center w-6 h-6 shrink-0 rounded-full bg-gray-100 dark:bg-gray-700 text-xs font-bold text-gray-600 dark:text-gray-300">{i + 1}</span>
                            <div className="min-w-0 flex-1">
                                <p className="text-sm font-medium text-gray-900 dark:text-white truncate">{g.title}</p>
                                {g.status !== 'done' && (
                                    <p className="text-xs text-gray-500 dark:text-gray-400">{t('plan.toGo', { amount: money(g.remaining) })}</p>
                                )}
                            </div>
                            <span className={`shrink-0 px-2 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${STATUS_STYLE[g.status]}`}>
                                {g.status === 'done' ? t('plan.status.done')
                                    : g.status === 'stalled' ? t('plan.status.stalled')
                                    : g.status === 'late' ? t('plan.status.late', { date: etaLabel(g.eta!), count: g.lateMonths })
                                    : g.status === 'onTrack' ? t('plan.status.onTrack', { date: etaLabel(g.eta!) })
                                    : etaLabel(g.eta!)}
                            </span>
                        </li>
                    ))}
                </ol>

                {plan.requiredMonthly !== null && (
                    <p className="text-sm text-gray-700 dark:text-gray-300">
                        {t('plan.required', { amount: money(plan.requiredMonthly) })}
                        {gap > 0 && pace.monthly !== null && <> {t('plan.gap', { amount: money(gap) })}</>}
                    </p>
                )}

                <div className="space-y-1">
                    <label htmlFor={sliderId} className="flex justify-between text-sm text-gray-700 dark:text-gray-300">
                        <span>{t('plan.whatIf')}</span>
                        <span className="font-semibold tabular-nums">+{money(extra)}</span>
                    </label>
                    <input
                        id={sliderId}
                        type="range"
                        min={0}
                        max={sliderMax}
                        step={1000}
                        value={extra}
                        onChange={(e) => setExtra(Number(e.target.value))}
                        className="w-full accent-primary-600"
                    />
                </div>

                </>)}

                <p className="text-xs text-gray-500 dark:text-gray-400">{t('plan.footnote')}</p>
            </section>
        </Card>
    );
}
