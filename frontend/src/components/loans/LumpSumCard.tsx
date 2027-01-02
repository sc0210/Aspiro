'use client';

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AmountInput } from '@/components/ui/AmountInput';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { usePrivacy } from '@/contexts/PrivacyContext';
import { useOptimizedDashboard } from '@/hooks/useOptimizedDashboard';
import { lumpSum, paymentsThrough, planInputs } from '@/lib/finance/payoffPlan';
import { localDateString } from '@/utils/formatters';
import { loanDue } from '@/lib/dashboard/today';
import type { DebtAccount } from '@/services/loanService';
import { formatCurrency, toTWD } from '@/utils/formatters';

interface Entry {
    day: string;
    amount: string;
    /** Clear it, whatever is owed on that day. */
    all: boolean;
}

/** What paying one large sum on a chosen day changes, loan by loan. Nothing is saved to the account. */
export function LumpSumCard({ loans }: { loans: DebtAccount[] }) {
    const { t } = useTranslation('loans');
    const { isValueVisible } = usePrivacy();
    const { data: dash } = useOptimizedDashboard('month');
    const stats = dash?.data?.stats;
    const [entries, setEntries] = useState<Record<string, Entry>>({});

    const today = localDateString(new Date());
    const { currency, loans: inputs, excluded } = planInputs(loans);
    const fmt = (v: number, code = currency) => (isValueVisible ? formatCurrency(v, code, { precision: 0 }) : '••••');

    const rows = inputs.flatMap((input) => {
        const loan = loans.find((l) => l.id === input.id);
        if (!loan || input.balance <= 0) return [];
        const due = loanDue(loan.payment_due_day, loan.last_payment_date);
        const entry = entries[input.id] ?? { day: due.date, amount: '', all: false };
        const valid = entry.day >= today;
        // An instalment already recorded is in the balance: do not take it off again.
        const payments = valid ? Math.max(0, paymentsThrough(due.date, entry.day, loan.payment_due_day) - (due.paid ? 1 : 0)) : 0;
        const amount = entry.all ? Infinity : Number(entry.amount) || 0;
        return [{ input, loan, entry, valid, asked: amount > 0, result: lumpSum(input, payments, valid ? amount : 0) }];
    });
    if (rows.length === 0) return null;

    const set = (id: string, entry: Entry) => setEntries((all) => ({ ...all, [id]: entry }));
    const total = rows.reduce((sum, r) => sum + r.result.paid, 0);
    const payment = rows.reduce((sum, r) => sum + r.input.minimumPayment, 0);
    const lowered = rows.reduce((sum, r) => sum + r.result.payment, 0);
    const cash = stats ? (Number(stats.life_wallet) || 0) + (Number(stats.emergency_wallet) || 0) : null;
    const cashAfter = cash === null ? null : cash - toTWD(total, currency);
    const saves = (v: number | null) => (v === null ? '' : t('lumpSum.saves', { saved: fmt(v) }));
    const field = 'mt-1 h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-gray-900 tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:border-gray-600 dark:bg-gray-900 dark:text-white';

    return (
        <Card as="section" padding="md" accent="rose">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{t('lumpSum.title')}</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('lumpSum.subtitle')}</p>

            <ul className="mt-3 divide-y divide-gray-100 dark:divide-gray-700">
                {rows.map(({ input, loan, entry, valid, asked, result }) => (
                    <li key={input.id}>
                        <fieldset className="grid grid-cols-1 items-end gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_10rem_12rem_auto]">
                            <legend className="sr-only">{[loan.name, loan.lender_name].filter(Boolean).join(' · ')}</legend>
                            <div className="min-w-0 self-center text-sm">
                                <p className="truncate font-medium text-gray-900 dark:text-white">{loan.name}</p>
                                <p className="text-gray-500 dark:text-gray-400">
                                    {[loan.lender_name, `${input.annualRatePct}%`, valid && t('lumpSum.owed', { amount: fmt(result.balance) })].filter(Boolean).join(' · ')}
                                </p>
                            </div>
                            <label className="text-sm text-gray-600 dark:text-gray-400">
                                {t('lumpSum.day')}
                                <input type="date" value={entry.day} min={today} className={field}
                                    onChange={(e) => set(input.id, { ...entry, day: e.target.value })} />
                            </label>
                            <label className="text-sm text-gray-600 dark:text-gray-400">
                                {t('lumpSum.amount')}
                                <AmountInput value={entry.all ? (isValueVisible ? String(Math.ceil(result.paid)) : '') : entry.amount}
                                    placeholder={entry.all && !isValueVisible ? '••••' : undefined} className={field}
                                    onValueChange={(amount) => set(input.id, { ...entry, amount, all: false })} />
                            </label>
                            <Button type="button" variant="outline" className="h-11" aria-pressed={entry.all}
                                onClick={() => set(input.id, { ...entry, amount: '', all: !entry.all })}>{t('lumpSum.all')}</Button>
                        </fieldset>
                        {asked && !valid && <p role="alert" className="pb-4 text-sm text-error-700 dark:text-error-400">{t('lumpSum.pickDay')}</p>}
                        {result.paid > 0 && (
                            <div className="space-y-1 pb-4 text-sm text-gray-700 dark:text-gray-300" aria-live="polite">
                                {result.payment === 0 ? (
                                    <p>{t('lumpSum.cleared', { payment: fmt(input.minimumPayment) })}{saves(result.saved)}</p>
                                ) : (
                                    <>
                                        <p>{t('lumpSum.lower', { from: fmt(input.minimumPayment), to: fmt(result.payment) })}{saves(result.saved)}</p>
                                        {result.shorter && (
                                            <p>{t(result.shorter.months > 0 ? 'lumpSum.shorter' : 'lumpSum.sameEnd', { count: result.shorter.months })}{saves(result.shorter.saved)}</p>
                                        )}
                                    </>
                                )}
                                {result.saved === null && <p className="text-amber-800 dark:text-amber-200">{t('lumpSum.never')}</p>}
                            </div>
                        )}
                    </li>
                ))}
            </ul>

            {total > 0 && (
                <dl className="grid grid-cols-1 gap-3 border-t border-gray-100 pt-4 text-sm sm:grid-cols-3 dark:border-gray-700">
                    <Figure label={t('lumpSum.total')} value={fmt(total)} />
                    <Figure label={t('lumpSum.payment')} value={`${fmt(payment)} → ${fmt(lowered)}`} hint={t('lumpSum.paymentHint')} />
                    {cash !== null && cashAfter !== null && (
                        <Figure label={t('lumpSum.cash')} value={`${fmt(cash, 'TWD')} → ${cashAfter < 0 ? '−' : ''}${fmt(Math.abs(cashAfter), 'TWD')}`}
                            hint={cashAfter < 0 ? t('lumpSum.short') : t('lumpSum.cashHint')} bad={cashAfter < 0} />
                    )}
                </dl>
            )}
            <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">{t('lumpSum.askBank')}</p>
            {excluded > 0 && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t('planner.excluded', { count: excluded, currency })}</p>}
        </Card>
    );
}

function Figure({ label, value, hint, bad = false }: { label: string; value: string; hint?: string; bad?: boolean }) {
    return (
        <div>
            <dt className="text-gray-600 dark:text-gray-400">{label}</dt>
            <dd className="text-lg font-semibold tabular-nums text-gray-900 dark:text-white">{value}</dd>
            {hint && <dd className={bad ? 'text-xs text-error-700 dark:text-error-400' : 'text-xs text-gray-500 dark:text-gray-400'}>{hint}</dd>}
        </div>
    );
}
