'use client';

import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDownIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { AmountInput } from '@/components/ui/AmountInput';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { usePrivacy } from '@/contexts/PrivacyContext';
import { useAppMode } from '@/hooks/useAppMode';
import { useOptimizedDashboard } from '@/hooks/useOptimizedDashboard';
import { useYearOfMonths } from '@/hooks/useYearOfMonths';
import {
    coerceCashPlanPrefs, HORIZON_MONTHS, planCash, RESERVE_MONTHS, typicalMonth,
    type CashPlan, type CashPlanPrefs, type PlannedItem,
} from '@/lib/goals/cashPlan';
import { businessToday } from '@/lib/portfolio/businessDate';
import { shiftMonth } from '@/lib/review';
import { cn } from '@/utils/cn';
import { formatMoney } from '@/utils/formatters';

const FIELD = 'w-full min-h-11 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-3 text-base sm:text-sm text-gray-900 dark:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500';
const LABEL = 'block space-y-1 text-sm text-gray-700 dark:text-gray-300';

const VERDICT_STYLE: Record<CashPlan['verdict'], string> = {
    ok: 'bg-prosperity-50 text-prosperity-800 dark:bg-prosperity-900/20 dark:text-prosperity-300',
    dips: 'bg-amber-50 text-amber-800 dark:bg-amber-900/20 dark:text-amber-300',
    short: 'bg-error-50 text-error-700 dark:bg-error-900/20 dark:text-error-300',
};

const FLOWS = ['out-once', 'out-monthly', 'in-once', 'in-monthly'] as const;

/** "Can I pay for this?": closed until asked, so the page does not fetch for it. */
export function PurchaseCheckCard() {
    const { t } = useTranslation('goals');
    const { isDemo, user } = useAppMode();
    const [open, setOpen] = useState(false);
    const panelId = useId();
    const identity = isDemo ? 'demo' : user?.id ?? 'anonymous';

    return (
        <Card>
            <h2>
                <button
                    type="button"
                    onClick={() => setOpen((o) => !o)}
                    aria-expanded={open}
                    aria-controls={panelId}
                    className="flex w-full min-h-11 items-center justify-between gap-2 rounded-lg text-left text-base font-semibold text-gray-900 dark:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                >
                    <span><span aria-hidden="true">🧾 </span>{t('purchase.title')}</span>
                    <ChevronDownIcon aria-hidden="true" className={cn('h-5 w-5 shrink-0 text-gray-500 transition-transform', open && 'rotate-180')} />
                </button>
            </h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('purchase.subtitle')}</p>
            <div id={panelId}>{open && <PurchaseCheck key={identity} storageKey={`aspiro-cash-plan:${identity}`} />}</div>
        </Card>
    );
}

// shortcut: plans live in this browser, so a phone and a computer keep separate lists; move them to the account if both need the same one.
function usePlanPrefs(key: string) {
    const [prefs, setPrefs] = useState<CashPlanPrefs>(() => {
        try {
            return coerceCashPlanPrefs(JSON.parse(localStorage.getItem(key) ?? 'null'));
        } catch {
            return { items: [] };
        }
    });
    const update = (change: Partial<CashPlanPrefs>) => {
        const next = { ...prefs, ...change };
        setPrefs(next);
        try {
            localStorage.setItem(key, JSON.stringify(next));
        } catch {
            // Private browsing or a full quota: the list still works until the page closes.
        }
    };
    return [prefs, update] as const;
}

function PurchaseCheck({ storageKey }: { storageKey: string }) {
    const { t, i18n } = useTranslation('goals');
    const { isValueVisible } = usePrivacy();
    const dashboard = useOptimizedDashboard();
    const trends = useYearOfMonths();
    const [prefs, update] = usePlanPrefs(storageKey);

    const currentMonth = businessToday().slice(0, 7);
    const months = useMemo(() => Array.from({ length: HORIZON_MONTHS + 1 }, (_, n) => shiftMonth(currentMonth, n)), [currentMonth]);
    const [amount, setAmount] = useState('');
    const [pickedMonth, setMonth] = useState(() => shiftMonth(currentMonth, 1));
    // A page left open past the end of the month still holds a month that is gone.
    const month = pickedMonth < currentMonth ? currentMonth : pickedMonth;
    const [monthlyCost, setMonthlyCost] = useState('');

    const stats = dashboard.data?.data?.stats;
    if (dashboard.isLoading || trends.isLoading) return <div className="flex justify-center py-6"><LoadingSpinner /></div>;
    // Without the records, a figure the user did not type would silently read as 0.
    const noRecords = trends.isError && (prefs.income === undefined || prefs.spending === undefined);
    if (!stats || noRecords) return <p role="alert" className="mt-3 text-sm text-error-700 dark:text-error-400">{t('purchase.failed')}</p>;

    const typical = typicalMonth(trends.data, currentMonth);
    const income = prefs.income ?? typical.income;
    const spending = prefs.spending ?? typical.spending;
    const cash = stats.life_wallet + stats.emergency_wallet;
    const price = Number(amount) || 0;
    const plan = planCash({
        cash, income, spending, items: prefs.items, currentMonth,
        purchase: { amount: price, month, monthlyCost: Number(monthlyCost) || 0 },
    });

    const money = (v: number) => (isValueVisible ? formatMoney(Math.round(v), 'TWD') : '••••');
    const monthFmt = new Intl.DateTimeFormat(i18n.language, { year: 'numeric', month: 'short' });
    const monthLabel = (key: string) => {
        const [y, m] = key.split('-').map(Number);
        return monthFmt.format(new Date(y, m - 1, 1));
    };

    // The purchase month, a year on, the end, and the lowest point, in date order.
    const at = months.indexOf(month);
    const rows = [...new Set([at, Math.min(at + 12, HORIZON_MONTHS), HORIZON_MONTHS, months.indexOf(plan.lowest.month)])]
        .sort((a, b) => a - b).map((n) => plan.points[n]);

    return (
        <div className="mt-4 space-y-5">
            <div className="grid gap-3 sm:grid-cols-3">
                <label className={LABEL}>
                    <span>{t('purchase.amount')}</span>
                    <AmountInput value={amount} onValueChange={setAmount} decimals={0} placeholder="0" className={FIELD} />
                </label>
                <label className={LABEL}>
                    <span>{t('purchase.month')}</span>
                    <select value={month} onChange={(e) => setMonth(e.target.value)} className={FIELD}>
                        {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
                    </select>
                </label>
                <label className={LABEL}>
                    <span>{t('purchase.monthlyCost')}</span>
                    <AmountInput value={monthlyCost} onValueChange={setMonthlyCost} decimals={0} placeholder="0" className={FIELD} />
                </label>
            </div>

            {/* With no spending there is no reserve to measure against, and everything would look affordable. */}
            {price > 0 && spending === 0 && <p role="status" className="text-sm text-amber-700 dark:text-amber-400">{t('purchase.needSpending')}</p>}
            {price > 0 && spending > 0 && (
                <div className="space-y-3">
                    <div role="status" className={cn('rounded-xl p-4 text-sm', VERDICT_STYLE[plan.verdict])}>
                        <p className="text-base font-semibold">{t(`purchase.verdict.${plan.verdict}`)}</p>
                        <p>{plan.verdict === 'ok'
                            ? t('purchase.okBody', { amount: money(plan.lowest.with), date: monthLabel(plan.lowest.month) })
                            : plan.verdict === 'dips'
                                ? t('purchase.dipsBody', { amount: money(plan.reserve), date: monthLabel(plan.dipsFrom!) })
                                : t('purchase.shortBody', { amount: money(-plan.lowest.with), date: monthLabel(plan.lowest.month) })}</p>
                        {plan.anyway && <p>{t(`purchase.anyway.${plan.anyway}`)}</p>}
                        <p>{plan.paybackMonths === null ? t('purchase.noPayback') : t('purchase.payback', { count: plan.paybackMonths })}</p>
                    </div>
                    <table className="w-full text-sm tabular-nums">
                        <caption className="sr-only">{t('purchase.tableCaption')}</caption>
                        <thead className="text-xs text-gray-500 dark:text-gray-400">
                            <tr>
                                <th scope="col" className="py-1 text-left font-medium">{t('purchase.colMonth')}</th>
                                <th scope="col" className="py-1 text-right font-medium">{t('purchase.colWithout')}</th>
                                <th scope="col" className="py-1 text-right font-medium">{t('purchase.colWith')}</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100 dark:divide-gray-700 text-gray-900 dark:text-white">
                            {rows.map((p) => (
                                <tr key={p.month}>
                                    <th scope="row" className="py-2 text-left font-normal">{monthLabel(p.month)}</th>
                                    <td className="py-2 text-right">{money(p.without)}</td>
                                    <td className={cn('py-2 text-right font-semibold', p.with < plan.reserve && 'text-error-700 dark:text-error-400')}>{money(p.with)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            <section className="space-y-3 border-t border-gray-200 pt-4 dark:border-gray-700">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t('purchase.basis')}</h3>
                    {(prefs.income !== undefined || prefs.spending !== undefined) && (
                        <Button variant="ghost" size="sm" onClick={() => update({ income: undefined, spending: undefined })}>{t('purchase.useRecords')}</Button>
                    )}
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                    <div className={LABEL}>
                        <span>{t('purchase.cash')}</span>
                        <p className="flex min-h-11 items-center font-semibold tabular-nums text-gray-900 dark:text-white">{money(cash)}</p>
                    </div>
                    {([['income', income], ['spending', spending]] as const).map(([key, value]) => (
                        <label key={key} className={LABEL}>
                            <span>{t(`purchase.${key}`)}</span>
                            {isValueVisible
                                ? <AmountInput value={value} onValueChange={(raw) => update({ [key]: Number(raw) || 0 })} decimals={0} className={FIELD} />
                                : <p className="flex min-h-11 items-center">••••</p>}
                        </label>
                    ))}
                </div>
            </section>

            <PlannedItems items={prefs.items} months={months} monthLabel={monthLabel} money={money}
                onChange={(items) => update({ items })} />

            <p className="text-xs text-gray-500 dark:text-gray-400">{t('purchase.footnote', { months: RESERVE_MONTHS })}</p>
        </div>
    );
}

function PlannedItems({ items, months, monthLabel, money, onChange }: {
    items: PlannedItem[];
    /** This month and the ones the projection covers. */
    months: string[];
    monthLabel: (key: string) => string;
    money: (v: number) => string;
    onChange: (items: PlannedItem[]) => void;
}) {
    const { t } = useTranslation('goals');
    const [name, setName] = useState('');
    const [amount, setAmount] = useState('');
    const [flow, setFlow] = useState<(typeof FLOWS)[number]>('out-once');
    const currentMonth = months[0];
    const [pickedMonth, setMonth] = useState(months[1]);
    // The projection's monthly flows begin next month, so a monthly plan cannot start in this one.
    const monthChoices = flow.endsWith('monthly') ? months.slice(1) : months;
    const month = pickedMonth < monthChoices[0] ? monthChoices[0] : pickedMonth;

    const add = (e: React.FormEvent) => {
        e.preventDefault();
        const [kind, repeat] = flow.split('-') as [PlannedItem['kind'], PlannedItem['repeat']];
        // Not crypto.randomUUID: it is missing on a plain-http address.
        const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        onChange([...items, { id, name: name.trim(), amount: Number(amount), kind, repeat, month }]);
        setName('');
        setAmount('');
    };

    return (
        <section className="space-y-3 border-t border-gray-200 pt-4 dark:border-gray-700">
            <div>
                <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t('purchase.plans')}</h3>
                <p className="text-sm text-gray-500 dark:text-gray-400">{t('purchase.plansHint')}</p>
            </div>
            {items.length > 0 && (
                <ul className="divide-y divide-gray-100 dark:divide-gray-700">
                    {[...items].sort((a, b) => a.month.localeCompare(b.month)).map((i) => {
                        const past = i.repeat === 'once' && i.month < currentMonth;
                        return (
                            <li key={i.id} className={cn('flex items-center gap-2 text-sm', past ? 'text-gray-500 dark:text-gray-400' : 'text-gray-900 dark:text-white')}>
                                <span className="min-w-0 flex-1 py-2">
                                    <span className="block truncate font-medium">{i.name}</span>
                                    <span className="block text-xs text-gray-500 dark:text-gray-400">
                                        {past ? t('purchase.past', { date: monthLabel(i.month) })
                                            : i.repeat === 'monthly' ? t(i.month < currentMonth ? 'purchase.monthlyRunning' : 'purchase.monthlyFrom', { date: monthLabel(i.month) })
                                            : i.month === currentMonth ? t('purchase.thisMonth')
                                            : monthLabel(i.month)}
                                    </span>
                                </span>
                                <span className="shrink-0 font-semibold tabular-nums">{i.kind === 'in' ? '+' : '−'}{money(i.amount)}</span>
                                <button type="button" onClick={() => onChange(items.filter((x) => x.id !== i.id))}
                                    aria-label={t('purchase.remove', { name: i.name })}
                                    className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500">
                                    <XMarkIcon className="h-4 w-4" />
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
            <form onSubmit={add} className="grid grid-cols-2 gap-2 lg:grid-cols-5">
                <input value={name} onChange={(e) => setName(e.target.value)} required pattern=".*\S.*" maxLength={60} aria-label={t('purchase.itemName')} placeholder={t('purchase.itemName')} className={FIELD} />
                <AmountInput value={amount} onValueChange={setAmount} decimals={0} min={1} required aria-label={t('purchase.itemAmount')} placeholder={t('purchase.itemAmount')} className={FIELD} />
                <select value={flow} onChange={(e) => setFlow(e.target.value as typeof flow)} aria-label={t('purchase.itemFlow')} className={FIELD}>
                    {FLOWS.map((f) => <option key={f} value={f}>{t(`purchase.flow.${f}`)}</option>)}
                </select>
                <select value={month} onChange={(e) => setMonth(e.target.value)} aria-label={t('purchase.itemMonth')} className={FIELD}>
                    {monthChoices.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
                </select>
                <Button type="submit" variant="secondary" className="col-span-2 min-h-11 lg:col-span-1">{t('purchase.add')}</Button>
            </form>
        </section>
    );
}
