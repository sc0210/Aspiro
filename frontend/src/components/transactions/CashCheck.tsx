'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useTranslation } from 'react-i18next';
import { PlusIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { AmountInput } from '@/components/ui/AmountInput';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { QueryErrorCard } from '@/components/ui/QueryErrorCard';
import { usePrivacy } from '@/contexts/PrivacyContext';
import { useAccessTier } from '@/hooks/useAccessTier';
import { useCashCheck } from '@/hooks/useCashCheck';
import { useDebounce } from '@/hooks/useDebounce';
import { useSplitBalances } from '@/hooks/useSplitBalances';
import { businessToday } from '@/lib/portfolio/businessDate';
import { coerceCashCheckPrefs, compareCash, type CashAccount, type CashCheckPrefs } from '@/lib/transactions/cashCheck';
import { editHrefFor, RETURN_TO_PARAM } from '@/lib/transactions/returnTo';
import type { CashCheckEntry } from '@/services/transactionService';
import { cn } from '@/utils/cn';
import { formatMoney, toTWD } from '@/utils/formatters';

const HERE = '/transactions/reconcile';
const FIELD = 'w-full min-h-11 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-3 text-base sm:text-sm text-gray-900 dark:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500';
const HEADING = 'text-base font-semibold text-gray-900 dark:text-white';
const MUTED = 'text-sm text-gray-500 dark:text-gray-400';
const LEAD_LINK = 'flex min-h-11 items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-gray-50 dark:hover:bg-gray-700/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500';

/** The add form, started as the entry that would close a hole in the books. */
const addHref = (fields: Record<string, string>) =>
  `/transactions/add?${new URLSearchParams({ currency: 'TWD', ...fields, [RETURN_TO_PARAM]: HERE })}`;

// shortcut: balances stay in this browser and never reach the server, so a phone and a computer keep separate lists; move them to the account if both need the same one.
function useCheckPrefs(key: string) {
  const [prefs, setPrefs] = useState<CashCheckPrefs>(() => {
    try {
      return coerceCashCheckPrefs(JSON.parse(localStorage.getItem(key) ?? 'null'));
    } catch {
      return { accounts: [] };
    }
  });
  const update = (change: Partial<CashCheckPrefs>) => {
    const next = { ...prefs, ...change };
    setPrefs(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Private browsing or a full quota: the check still works until the page closes.
    }
  };
  return [prefs, update] as const;
}

/** Compare what the accounts really hold with the books, then point at the entries that may explain the gap. */
export function CashCheck({ storageKey }: { storageKey: string }) {
  const { t } = useTranslation('transactions');
  const { isValueVisible } = usePrivacy();
  const [prefs, update] = useCheckPrefs(storageKey);
  const books = useCashCheck();
  const splits = useSplitBalances();
  // Not known to be premium yet, the balances are not even asked for: that is not "nobody owes anything".
  const tier = useAccessTier();

  const partners = (splits.data ?? []).flatMap((p) => p.balances).reduce((sum, b) => sum + toTWD(b.net, b.currency), 0);
  const filled = prefs.accounts.some((a) => a.amount !== '');
  const result = books.data && filled ? compareCash(prefs.accounts, books.data, partners) : null;
  const gap = useDebounce(result?.gap ?? 0, 500);
  // Matched up to that day, so the cause is later. A week's slack: an entry may be dated before it was typed.
  const since = prefs.matchedOn ? new Date(Date.parse(prefs.matchedOn) - 7 * 86_400_000).toISOString().slice(0, 10) : undefined;
  const leads = useCashCheck(gap, since, gap !== 0);

  const money = (v: number) => (isValueVisible ? formatMoney(Math.round(v), 'TWD') : '••••');

  if (books.isError && !books.data) return <QueryErrorCard onRetry={() => void books.refetch()} />;
  if (!books.data || splits.isLoading || tier.isLoading) return <div className="flex justify-center py-10"><LoadingSpinner /></div>;

  const lines: [string, number][] = [
    ['life', books.data.life],
    ['emergency', books.data.emergency],
    ['held', books.data.held],
    [partners > 0 ? 'partnersOwe' : 'youOwe', -partners],
  ];
  const adjust = result && result.gap !== 0 ? addHref({
    type: result.gap < 0 ? 'expense' : 'income', amount: String(Math.abs(result.gap)),
    description: t('cashCheck.adjustName'), category: 'Others', passThrough: '1',
  }) : null;

  return (
    <>
      <Card className="space-y-5">
        {(['cash', 'card'] as const).map((kind) => (
          <Accounts key={kind} kind={kind} accounts={prefs.accounts.filter((a) => a.kind === kind)} hidden={!isValueVisible}
            onChange={(mine) => update({ accounts: [...prefs.accounts.filter((a) => a.kind !== kind), ...mine] })} />
        ))}
        <p className={MUTED}>{t('cashCheck.privacy')}</p>
      </Card>

      <Card className="space-y-3">
        <h2 className={HEADING}>{t('cashCheck.result')}</h2>
        <dl className="space-y-1.5 text-sm text-gray-700 dark:text-gray-300">
          {lines.filter(([key, v]) => v !== 0 || key === 'life').map(([key, v]) => (
            <Line key={key} label={t(`cashCheck.${key}`)} value={money(v)} />
          ))}
          <Line strong label={t('cashCheck.expected')} value={money(compareCash([], books.data, partners).expected)} />
          {result && <Line strong label={t('cashCheck.actual')} value={money(result.actual)} />}
        </dl>
        {(splits.isError || tier.isError) && <p role="alert" className="text-sm text-amber-700 dark:text-amber-400">{t('cashCheck.splitsFailed')}</p>}
        {!result ? <p className={MUTED}>{t('cashCheck.fillFirst')}</p> : (
          <p role="status" className={cn('rounded-lg px-3 py-2 text-sm font-medium', result.gap === 0
            ? 'bg-prosperity-50 text-prosperity-800 dark:bg-prosperity-900/20 dark:text-prosperity-300'
            : 'bg-amber-50 text-amber-800 dark:bg-amber-900/20 dark:text-amber-300')}>
            {t(result.gap === 0 ? 'cashCheck.match' : result.gap < 0 ? 'cashCheck.short' : 'cashCheck.over', { amount: money(Math.abs(result.gap)) })}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {result?.gap === 0 && prefs.matchedOn !== businessToday() && (
            <Button type="button" variant="secondary" className="min-h-11" onClick={() => update({ matchedOn: businessToday() })}>{t('cashCheck.markMatched')}</Button>
          )}
          {prefs.matchedOn && (
            <p className={MUTED}>
              {t('cashCheck.lastMatched', { date: prefs.matchedOn })}{' '}
              <button type="button" onClick={() => update({ matchedOn: undefined })}
                className="min-h-11 rounded px-1 font-medium text-primary-700 underline underline-offset-2 dark:text-primary-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500">
                {t('cashCheck.clearMatched')}
              </button>
            </p>
          )}
        </div>
      </Card>

      {adjust && (
        <Card className="space-y-4">
          <h2 className={HEADING}>{t('cashCheck.leads')}</h2>
          {leads.isError ? <QueryErrorCard onRetry={() => void leads.refetch()} />
            : !leads.data || gap !== result?.gap ? <div className="flex justify-center py-4"><LoadingSpinner /></div>
            : (
              <>
                {leads.data.unpaid_buys.length > 0 && (
                  <Lead title={t('cashCheck.unpaid')} hint={t('cashCheck.unpaidHint')}>
                    {leads.data.unpaid_buys.map((b) => (
                      <li key={b.holding_id}>
                        <Link className={LEAD_LINK} href={addHref({
                          type: 'expense', amount: String(Math.round(b.cost)), description: b.description,
                          category: 'Investment Purchase', date: b.day,
                        })}>
                          <LeadText day={b.day} text={b.description} amount={`≈ ${money(b.cost)}`} />
                        </Link>
                      </li>
                    ))}
                  </Lead>
                )}
                {leads.data.repeated.length > 0 && (
                  <Lead title={t('cashCheck.repeated')} hint={t('cashCheck.repeatedHint')}>
                    {leads.data.repeated.map((pair) => (
                      <li key={pair[0].id} className="py-1">
                        {pair.map((e) => <EntryLink key={e.id} entry={e} money={money} />)}
                      </li>
                    ))}
                  </Lead>
                )}
                {leads.data.exact.length > 0 && (
                  <Lead title={t('cashCheck.exact')} hint={t('cashCheck.exactHint')}>
                    {leads.data.exact.map((e) => <li key={e.id}><EntryLink entry={e} money={money} /></li>)}
                  </Lead>
                )}
                {leads.data.unpaid_buys.length + leads.data.repeated.length + leads.data.exact.length === 0 && (
                  <p className={MUTED}>{t('cashCheck.noLeads')}</p>
                )}
              </>
            )}
          <div className="space-y-2 border-t border-gray-200 pt-4 dark:border-gray-700">
            <p className={MUTED}>{t('cashCheck.adjustHint')}</p>
            <Button variant="secondary" className="min-h-11" asChild><Link href={adjust}>{t('cashCheck.adjust')}</Link></Button>
          </div>
        </Card>
      )}
    </>
  );
}

function Accounts({ kind, accounts, hidden, onChange }: {
  kind: CashAccount['kind'];
  accounts: CashAccount[];
  hidden: boolean;
  onChange: (accounts: CashAccount[]) => void;
}) {
  const { t } = useTranslation('transactions');
  const set = (id: string, change: Partial<CashAccount>) => onChange(accounts.map((a) => (a.id === id ? { ...a, ...change } : a)));
  // With amounts hidden, the one being typed stays readable until the field is left.
  const [typing, setTyping] = useState<string | null>(null);
  // Not crypto.randomUUID: it is missing on a plain-http address.
  const add = () => onChange([...accounts, { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, name: '', amount: '', kind }]);
  return (
    <section className="space-y-2" aria-label={t(`cashCheck.${kind}.title`)}>
      <h2 className={HEADING}>{t(`cashCheck.${kind}.title`)}</h2>
      <p className={MUTED}>{t(`cashCheck.${kind}.hint`)}</p>
      {accounts.map((a, i) => (
        <div key={a.id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.75rem] gap-2">
          <input value={a.name} onChange={(e) => set(a.id, { name: e.target.value })} maxLength={40}
            aria-label={t('cashCheck.accountName', { n: i + 1 })} placeholder={t(`cashCheck.${kind}.placeholder`)} className={FIELD} />
          {hidden && a.amount !== '' && typing !== a.id
            ? <span className={cn(FIELD, 'flex items-center')}>••••</span>
            : <AmountInput value={a.amount} onValueChange={(amount) => set(a.id, { amount })} placeholder="0"
              onFocus={() => setTyping(a.id)} onBlur={() => setTyping(null)}
              aria-label={t('cashCheck.accountAmount', { name: a.name || i + 1 })} className={cn(FIELD, 'tabular-nums')} />}
          <button type="button" onClick={() => onChange(accounts.filter((x) => x.id !== a.id))}
            aria-label={t('cashCheck.remove', { name: a.name || i + 1 })}
            className="grid h-11 w-11 place-items-center rounded-lg text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500">
            <XMarkIcon className="h-4 w-4" />
          </button>
        </div>
      ))}
      <Button type="button" variant="outline" className="min-h-11 gap-1.5" onClick={add}>
        <PlusIcon className="h-4 w-4" aria-hidden="true" />{t(`cashCheck.${kind}.add`)}
      </Button>
    </section>
  );
}

function Line({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn('flex items-baseline justify-between gap-3', strong && 'font-semibold text-gray-900 dark:text-white')}>
      <dt>{label}</dt>
      <dd className="shrink-0 tabular-nums">{value}</dd>
    </div>
  );
}

function Lead({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{title}</h3>
      <p className={MUTED}>{hint}</p>
      <ul className="-mx-2 mt-1 divide-y divide-gray-100 dark:divide-gray-700">{children}</ul>
    </section>
  );
}

function LeadText({ day, text, amount }: { day: string; text: string; amount: string }) {
  return (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-gray-900 dark:text-white">{text}</span>
        <span className="block text-xs text-gray-500 dark:text-gray-400">{day}</span>
      </span>
      <span className="shrink-0 font-semibold tabular-nums text-gray-900 dark:text-white">{amount}</span>
    </>
  );
}

function EntryLink({ entry, money }: { entry: CashCheckEntry; money: (v: number) => string }) {
  return (
    <Link href={editHrefFor(entry.id, HERE)} className={LEAD_LINK}>
      <LeadText day={entry.day} text={entry.description} amount={money(entry.amount)} />
    </Link>
  );
}
