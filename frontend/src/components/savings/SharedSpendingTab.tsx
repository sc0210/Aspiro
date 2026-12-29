'use client';

import { RelatedMoneyLinks } from '@/components/layout/RelatedMoneyLinks';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronDownIcon, PlusIcon } from '@heroicons/react/24/outline';
import { apiClient, ApiError } from '@/lib/api-client';
import { invalidateAllFinancialData, QUERY_KEYS } from '@/hooks/useDataSynchronization';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import NewSplitModal from './NewSplitModal';
import SettleUpModal, { type SettleTarget } from './SettleUpModal';
import AmendSplitModal from './AmendSplitModal';
import SplitInsights from './SplitInsights';
import SharedBillsFilter from './SharedBillsFilter';
import SharedBillRow from './SharedBillRow';
import { dayLabel, money, shortDate, STATUS_STYLE } from './sharedBillFormat';
import { accepted, currenciesByUse, EMPTY_FILTER, filterSplits, monthLabel, monthOf, owedByBill, type SplitFilter, partnerLabels, summarize } from './sharedSpendingStats';
import type { PeerBalanceOut, PeerConnectionOut, RecurringSplitOut, SettlementOut, SplitOut, SplitPolicy } from '@/shared/types';
import { EVERY, perMonth, type RepeatFrequency } from '@/lib/savings/nextMonth';

import { Card } from '@/components/ui/Card';
import { DemoNotice } from '@/components/ui/DemoNotice';
/** Rows each history list shows before "Show more". */
const PAGE = 10;

const SETTLEMENT_STYLE: Record<SettlementOut['status'], string> = {
  proposed: STATUS_STYLE.proposed,
  confirmed: STATUS_STYLE.active,
  declined: STATUS_STYLE.declined,
  voided: STATUS_STYLE.voided,
};

/**
 * Bills split with a partner. Each person's account holds only their share once
 * the partner accepts; nothing reaches a partner's account before that. The
 * balance is what the accepted splits leave one owing the other, less what has
 * been paid back. Paying back changes neither account, only the balance.
 */
export interface SharedSpendingDemo {
  splits: SplitOut[];
  balances: PeerBalanceOut[];
  settlements: SettlementOut[];
  recurring?: RecurringSplitOut[];
}

/**
 * demo: show these sample rows, read-only. Nothing is fetched and no action is
 * offered, since nothing can be saved.
 */
export default function SharedSpendingTab({ connections, demo }: { connections: PeerConnectionOut[]; demo?: SharedSpendingDemo }) {
  const readOnly = demo !== undefined;
  const { t, i18n } = useTranslation(['common', 'transactions']);
  const queryClient = useQueryClient();
  const [splits, setSplits] = useState<SplitOut[]>([]);
  const [balances, setBalances] = useState<PeerBalanceOut[]>([]);
  // undefined: not loaded (or failed to load): the select stays disabled rather
  // than show a default the server may not hold.
  const [policies, setPolicies] = useState<Record<string, SplitPolicy | undefined>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [isNewOpen, setIsNewOpen] = useState(false);
  // Cancelling, directly (the payer) or by accepting the partner's request: both ask first.
  const [confirmCancel, setConfirmCancel] = useState<{ split: SplitOut; viaRequest: boolean } | null>(null);
  const [billFilter, setBillFilter] = useState<SplitFilter>(EMPTY_FILTER);
  const [billLimit, setBillLimit] = useState(PAGE);
  const [repaymentLimit, setRepaymentLimit] = useState(PAGE);
  const [settlements, setSettlements] = useState<SettlementOut[]>([]);
  const [settleTarget, setSettleTarget] = useState<SettleTarget | null>(null);
  const [settingsOpen, setSettingsOpen] = useState<string | null>(null);
  const [amendTarget, setAmendTarget] = useState<SplitOut | null>(null);
  const [recurring, setRecurring] = useState<RecurringSplitOut[]>([]);
  const [confirmStop, setConfirmStop] = useState<RecurringSplitOut | null>(null);
  // A reminder's outcome, and the partners already reminded this visit (one a day server-side).
  const [notice, setNotice] = useState('');
  const [reminded, setReminded] = useState<Set<string>>(() => new Set());
  // Per partner: ring the bell for their bills and repayments. undefined: not loaded.
  const [notify, setNotifyState] = useState<Record<string, boolean | undefined>>({});

  const load = useCallback(async () => {
    if (demo) {
      setSplits(demo.splits);
      setBalances(demo.balances);
      setSettlements(demo.settlements);
      setRecurring(demo.recurring ?? []);
      setLoading(false);
      return;
    }
    try {
      const [s, b, p, r] = await Promise.all([
        apiClient.listSplits(), apiClient.getSplitBalances(), apiClient.listSettlements(),
        apiClient.listRecurringSplits(),
      ]);
      setSplits(s.data ?? []);
      setBalances(b.data ?? []);
      setSettlements(p.data ?? []);
      setRecurring(r.data ?? []);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : t('savings.splits.errors.loadFailed', 'Failed to load shared bills'));
    } finally {
      setLoading(false);
    }
  }, [t, demo]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (readOnly) return;
    void Promise.all(connections.map(async (c) => {
      try {
        const res = await apiClient.getPeerPrefs(c.id);
        return [c.id, res.data] as const;
      } catch {
        return [c.id, undefined] as const;
      }
    })).then((pairs) => {
      setPolicies(Object.fromEntries(pairs.map(([id, p]) => [id, p?.split_policy])));
      setNotifyState(Object.fromEntries(pairs.map(([id, p]) => [id, p?.notify])));
    });
  }, [connections, readOnly]);

  // Every split change writes ledger rows: refresh transactions, wallets, review.
  const changed = useCallback(async () => {
    await load();
    invalidateAllFinancialData(queryClient);
  }, [load, queryClient]);

  // Repayments write no ledger rows: refresh this tab, the balance the
  // dashboard shows and the home page's waiting-on-you count, nothing else.
  const repaid = useCallback(async () => {
    await load();
    void queryClient.invalidateQueries({ queryKey: [QUERY_KEYS.SPLIT_BALANCES] });
    void queryClient.invalidateQueries({ queryKey: [QUERY_KEYS.TODAY_STATUS] });
  }, [load, queryClient]);

  // ledger: whether the action writes ledger rows (splits do; repayments don't).
  const remind = async (connectionId: string, name: string) => {
    setBusyId(`remind-${connectionId}`);
    setError('');
    setNotice('');
    try {
      await apiClient.remindPartner(connectionId);
      setNotice(t('savings.splits.remind.sent', 'Reminder sent to {{name}}.', { name }));
      setReminded((prev) => new Set(prev).add(connectionId));
    } catch (err) {
      // Already reminded today (after a reload, say): the button should say so too.
      if (err instanceof ApiError && err.status === 429) setReminded((prev) => new Set(prev).add(connectionId));
      setError(err instanceof Error ? err.message : t('savings.splits.errors.actionFailed', 'That didn’t work'));
    } finally {
      setBusyId(null);
    }
  };

  const act = async (item: { id: string }, run: () => Promise<unknown>, ledger = true) => {
    setNotice(''); // a reminder's "sent" is old news once something else is done
    setBusyId(item.id);
    try {
      await run();
      await (ledger ? changed() : repaid());
    } catch (err) {
      const message = err instanceof Error ? err.message : t('savings.splits.errors.actionFailed', 'That didn’t work');
      // A refusal often means the bill moved under this view (409): show it as it is
      // now. The reload clears errors on success, so the message goes after it.
      await load();
      setError(message);
    } finally {
      setBusyId(null);
    }
  };

  const setPolicy = async (connectionId: string, policy: SplitPolicy) => {
    const previous = policies[connectionId];
    setPolicies((p) => ({ ...p, [connectionId]: policy }));
    try {
      await apiClient.setPeerPrefs(connectionId, { split_policy: policy });
    } catch (err) {
      // Show what the server still holds, not the choice that didn't save.
      setPolicies((p) => ({ ...p, [connectionId]: previous }));
      setError(err instanceof Error ? err.message : t('savings.splits.errors.actionFailed', 'That didn’t work'));
    }
  };

  const setNotify = async (connectionId: string, on: boolean) => {
    const previous = notify[connectionId];
    setNotifyState((n) => ({ ...n, [connectionId]: on }));
    try {
      await apiClient.setPeerPrefs(connectionId, { notify: on });
    } catch (err) {
      setNotifyState((n) => ({ ...n, [connectionId]: previous }));
      setError(err instanceof Error ? err.message : t('savings.splits.errors.actionFailed', 'That didn’t work'));
    }
  };

  const inbox = splits.filter((s) => s.status === 'proposed' && !s.created_by_me);
  // Changes my partner proposed to an accepted split: mine to answer.
  const changesForMe = splits.filter((s) => s.status === 'active' && s.pending_amendment && !s.pending_amendment.proposed_by_me);
  const others = useMemo(() => splits.filter((s) => !(s.status === 'proposed' && !s.created_by_me)), [splits]);
  // Repayments my partner says they sent me: I confirm they arrived.
  const toConfirm = settlements.filter((p) => p.status === 'proposed' && !p.created_by_me);
  const repayments = settlements.filter((p) => !(p.status === 'proposed' && !p.created_by_me));
  // The server lists declined and cancelled bills after all the others; a stable sort puts them in their day.
  const shownBills = useMemo(
    () => [...filterSplits(others, billFilter)].sort((a, b) => b.split_date.localeCompare(a.split_date)), [others, billFilter]);
  const billsShown = wholeDays(shownBills, billLimit);
  const billMonths = useMemo(() => {
    const months = new Map<string, Map<string, SplitOut[]>>();
    for (const s of shownBills.slice(0, billsShown)) {
      const days = months.get(monthOf(s.split_date)) ?? new Map<string, SplitOut[]>();
      days.set(s.split_date, [...(days.get(s.split_date) ?? []), s]);
      months.set(monthOf(s.split_date), days);
    }
    return [...months].map(([month, days]) => [month, [...days]] as const);
  }, [shownBills, billsShown]);
  // What each accepted bill still has owing once repayments count (oldest paid first).
  const owed = useMemo(() => owedByBill(splits, balances), [splits, balances]);
  // One naming for partners everywhere on the tab, from every bill (see partnerLabels).
  const labels = useMemo(() => partnerLabels(splits), [splits]);
  // Insights follow the partner choice (only that one: month and the rest have their own controls there).
  const insightSplits = useMemo(
    () => (billFilter.partner ? splits.filter((s) => s.connection_id === billFilter.partner) : splits),
    [splits, billFilter.partner],
  );

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Said until there is a bill to show it. */}
      {!loading && splits.length === 0 && (
        <p className="text-sm text-gray-600 dark:text-gray-400">
          {t('savings.splits.intro', 'Split a bill and each of you records only your own share.')}
        </p>
      )}
      <div className="flex items-center justify-between gap-3">
        <RelatedMoneyLinks current="splits" />
        {!readOnly && (
        <button
          type="button"
          onClick={() => setIsNewOpen(true)}
          className="ml-auto shrink-0 inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-lg bg-primary-700 hover:bg-primary-800 text-white text-sm font-semibold"
        >
          <PlusIcon className="w-4 h-4" aria-hidden="true" />
          {t('savings.splits.new', 'Split a bill')}
        </button>
        )}
      </div>

      {readOnly && (
        <DemoNotice>{t('savings.splits.demoSample', 'Sample shared bills. Sign in to split real bills with a partner and settle up.')}</DemoNotice>
      )}

      {error && <p role="alert" className="text-sm text-error-700 dark:text-error-400">{error}</p>}
      {notice && <p role="status" className="text-sm text-prosperity-700 dark:text-prosperity-400">{notice}</p>}

      {/* Balances */}
      <section aria-label={t('savings.splits.balances', 'Balances')} className="grid gap-3 sm:grid-cols-2">
        {balances.map((b) => (
          <Card key={b.connection_id} padding="sm">
            {/* The sentence names the partner; a heading above it said it twice. */}
            {b.balances.every((x) => x.net === 0) ? (
              <p className="text-sm font-semibold text-gray-900 dark:text-white">
                {t('savings.splits.settledWith', 'All square with {{name}}', { name: b.partner_name })}
              </p>
            ) : b.balances.filter((x) => x.net !== 0).map((x) => (
              <div key={x.currency} className="flex items-center justify-between gap-2">
                <p className={`text-base font-semibold ${x.net > 0
                  ? 'text-prosperity-700 dark:text-prosperity-400' : 'text-error-700 dark:text-error-400'}`}>
                  {x.net > 0
                    ? t('savings.splits.owesYou', '{{name}} owes you {{amount}}', { name: b.partner_name, amount: money(x.net, x.currency) })
                    : t('savings.splits.youOwe', 'You owe {{name}} {{amount}}', { name: b.partner_name, amount: money(x.net, x.currency) })}
                </p>
                {!readOnly && (
                  <div className="shrink-0 flex items-center gap-1">
                    {/* They owe you: a nudge, once a day, alongside recording a repayment. */}
                    {x.net > 0 && connections.some((c) => c.id === b.connection_id) && (
                      <button type="button" onClick={() => void remind(b.connection_id, b.partner_name)}
                        disabled={reminded.has(b.connection_id) || busyId === `remind-${b.connection_id}`}
                        className="min-h-[44px] px-3 rounded-lg text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50">
                        {reminded.has(b.connection_id)
                          ? t('savings.splits.remind.done', 'Reminded')
                          : t('savings.splits.remind.button', 'Remind')}
                      </button>
                    )}
                    <button type="button"
                      onClick={() => setSettleTarget({ connectionId: b.connection_id, partnerName: b.partner_name, currency: x.currency, net: x.net })}
                      className="min-h-[44px] px-3 rounded-lg border border-gray-300 dark:border-gray-600 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700">
                      {t('savings.splits.settle.button', 'Settle up')}
                    </button>
                  </div>
                )}
              </div>
            ))}
            {/* A former partner keeps their balance card, but has no setting left. */}
            {!readOnly && connections.some((c) => c.id === b.connection_id) && (
            <>
            {/* Set once and rarely again: folded on a phone. */}
            <button type="button" aria-expanded={settingsOpen === b.connection_id} aria-controls={`split-settings-${b.connection_id}`}
              onClick={() => setSettingsOpen((id) => (id === b.connection_id ? null : b.connection_id))}
              className="sm:hidden -mb-2 min-h-[44px] inline-flex items-center gap-1 text-xs font-medium text-gray-600 dark:text-gray-400 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500">
              {t('savings.splits.settings', 'Bill settings')}
              <ChevronDownIcon className={`w-4 h-4 transition-transform ${settingsOpen === b.connection_id ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
            <div id={`split-settings-${b.connection_id}`} className={`${settingsOpen === b.connection_id ? 'block' : 'hidden'} sm:block`}>
            <label className="mt-3 block text-xs text-gray-600 dark:text-gray-400">
              {t('savings.splits.policyLabel', 'Bills from {{name}}', { name: b.partner_name })}
              <select
                value={policies[b.connection_id] ?? ''}
                disabled={policies[b.connection_id] === undefined}
                onChange={(e) => void setPolicy(b.connection_id, e.target.value as SplitPolicy)}
                className="mt-1 w-full px-2 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
              >
                {policies[b.connection_id] === undefined && <option value="">…</option>}
                <option value="approve_each">{t('savings.splits.policy.approve_each', 'Ask me each time')}</option>
                <option value="auto_accept">{t('savings.splits.policy.auto_accept', 'Add to my account automatically')}</option>
                <option value="off">{t('savings.splits.policy.off', 'Don’t allow')}</option>
              </select>
            </label>
            <label className="mt-2 flex items-center gap-2 min-h-[44px] text-xs text-gray-600 dark:text-gray-400 cursor-pointer">
              <input
                type="checkbox"
                checked={notify[b.connection_id] ?? true}
                disabled={notify[b.connection_id] === undefined}
                onChange={(e) => void setNotify(b.connection_id, e.target.checked)}
                className="w-4 h-4 rounded border-gray-300 dark:border-gray-600 text-primary-600 focus-visible:ring-2 focus-visible:ring-primary-500"
              />
              {t('savings.splits.notifyLabel', 'Notify me about {{name}}’s bills and repayments', { name: b.partner_name })}
            </label>
            </div>
            </>
            )}
          </Card>
        ))}
      </section>

      {/* Waiting for my answer */}
      {(inbox.length > 0 || toConfirm.length > 0 || changesForMe.length > 0) && (
        <section aria-label={t('savings.splits.inbox', 'Waiting for you')} className="space-y-2">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t('savings.splits.inbox', 'Waiting for you')}</h3>
          {changesForMe.map((s) => {
            const change = s.pending_amendment!;
            const asksCancel = change.kind === 'cancel';
            return (
              <div key={`change-${s.id}`} className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="flex-1 text-sm text-amber-900 dark:text-amber-100">
                  <p className="font-semibold">
                    {asksCancel
                      ? t('savings.splits.cancelRequest.prompt', '{{name}} asks to cancel “{{description}}”', { name: s.partner_name, description: s.description })
                      : t('savings.splits.amend.prompt', '{{name}} wants to change “{{description}}”', { name: s.partner_name, description: s.description })}
                  </p>
                  <p>
                    {asksCancel
                      ? t('savings.splits.cancelRequest.detail', 'If you accept, you carry the whole {{total}} again and {{name}}’s share is removed.', {
                        total: money(s.total_amount, s.currency), name: s.partner_name,
                      })
                      : <>
                        {change.description !== s.description && `${change.description} · `}
                        {money(s.total_amount, s.currency)} → {money(change.total_amount, s.currency)} · {t('savings.splits.shares', 'you {{mine}} / {{name}} {{theirs}}', {
                          mine: money(change.my_share, s.currency), theirs: money(change.partner_share, s.currency), name: s.partner_name,
                        })}
                      </>}
                  </p>
                </div>
                {!readOnly && <div className="flex gap-2">
                  <button type="button" disabled={busyId === s.id}
                    onClick={() => (asksCancel
                      ? setConfirmCancel({ split: s, viaRequest: true })
                      : act(s, () => apiClient.respondToAmendment(s.id, 'accept')))}
                    className="min-h-[44px] px-4 rounded-lg bg-green-700 hover:bg-green-800 text-white text-sm font-medium disabled:opacity-50">
                    {t('savings.accept', 'Accept')}
                  </button>
                  <button type="button" disabled={busyId === s.id}
                    onClick={() => act(s, () => apiClient.respondToAmendment(s.id, 'decline'), false)}
                    className="min-h-[44px] px-4 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 text-sm font-medium disabled:opacity-50">
                    {t('savings.decline', 'Decline')}
                  </button>
                </div>}
              </div>
            );
          })}
          {inbox.map((s) => (
            <div key={s.id} className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="flex-1 text-sm text-amber-900 dark:text-amber-100">
                <p className="font-semibold">{s.description} · {money(s.total_amount, s.currency)}</p>
                <p>{t('savings.splits.yourShare', 'Your share: {{amount}}', { amount: money(s.my_share, s.currency) })}
                  {' · '}{s.payer_is_me ? t('savings.splits.youPaid', 'you paid') : t('savings.splits.theyPaid', '{{name}} paid', { name: s.partner_name })}
                </p>
              </div>
              {!readOnly && <div className="flex gap-2">
                <button type="button" disabled={busyId === s.id}
                  onClick={() => act(s, () => apiClient.respondToSplit(s.id, {
                    // What this card shows: refused if the creator has edited it since.
                    action: 'accept', seen_total: s.total_amount, seen_my_share: s.my_share,
                  }))}
                  className="min-h-[44px] px-4 rounded-lg bg-green-700 hover:bg-green-800 text-white text-sm font-medium disabled:opacity-50">
                  {t('savings.accept', 'Accept')}
                </button>
                <button type="button" disabled={busyId === s.id}
                  onClick={() => act(s, () => apiClient.respondToSplit(s.id, { action: 'decline' }))}
                  className="min-h-[44px] px-4 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 text-sm font-medium disabled:opacity-50">
                  {t('savings.decline', 'Decline')}
                </button>
              </div>}
            </div>
          ))}
          {toConfirm.map((p) => (
            <div key={p.id} className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="flex-1 text-sm text-amber-900 dark:text-amber-100">
                <p className="font-semibold">
                  {t('savings.splits.settle.confirmPrompt', '{{name}} says they paid you back {{amount}}', { name: p.partner_name, amount: money(p.amount, p.currency) })}
                </p>
                <p>{shortDate(p.settled_on, i18n?.language || 'en')}{p.note ? ` · ${p.note}` : ''}</p>
              </div>
              {!readOnly && <div className="flex gap-2">
                <button type="button" disabled={busyId === p.id}
                  onClick={() => act(p, () => apiClient.respondToSettlement(p.id, 'confirm'), false)}
                  className="min-h-[44px] px-4 rounded-lg bg-green-700 hover:bg-green-800 text-white text-sm font-medium disabled:opacity-50">
                  {t('savings.splits.settle.confirm', 'It arrived')}
                </button>
                <button type="button" disabled={busyId === p.id}
                  onClick={() => act(p, () => apiClient.respondToSettlement(p.id, 'decline'), false)}
                  className="min-h-[44px] px-4 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 text-sm font-medium disabled:opacity-50">
                  {t('savings.splits.settle.decline', 'Not received')}
                </button>
              </div>}
            </div>
          ))}
        </section>
      )}

      {/* History */}
      <section aria-label={t('savings.splits.history', 'Shared bills')} className="space-y-2">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t('savings.splits.history', 'Shared bills')}</h3>
        {!loading && others.length === 0 && (
          <p className="text-sm text-gray-600 dark:text-gray-400">{t('savings.splits.empty', 'No shared bills yet.')}</p>
        )}
        {others.length > 0 && (
          <SharedBillsFilter splits={others} shown={shownBills} filter={billFilter}
            onChange={(f) => { setBillFilter(f); setBillLimit(PAGE); }} partnerLabels={labels} />
        )}
        {others.length > 0 && shownBills.length === 0 && (
          <p className="text-sm text-gray-600 dark:text-gray-400">{t('savings.splits.filter.noMatch', 'No bills match these filters.')}</p>
        )}
        {/* A card a month: the list runs back a year or more. */}
        {billMonths.map(([month, days]) => (
          <div key={month}>
            <h4 className="pt-1 pb-2 text-xs font-semibold uppercase tracking-wide text-gray-600 dark:text-gray-400">
              {monthLabel(month, i18n?.language || 'en')}
            </h4>
            <Card padding="none" clip>
              {days.map(([day, bills]) => (
                <section key={day} aria-labelledby={`bills-${day}`} className="border-t border-gray-200 first:border-t-0 dark:border-gray-700">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 bg-gray-100 px-4 py-2 text-xs dark:bg-gray-700/50">
                    <h5 id={`bills-${day}`} className="font-semibold text-gray-900 dark:text-white">{dayLabel(day, i18n?.language || 'en')}</h5>
                    <DayTotal bills={bills} />
                  </div>
                  <ul className="divide-y divide-gray-100 dark:divide-gray-700">
                    {bills.map((s) => (
                      <SharedBillRow key={s.id} split={s} left={owed.get(s.id)}
                        partnerLabel={labels.size > 1 ? labels.get(s.connection_id) : undefined} readOnly={readOnly} busy={busyId === s.id}
                        onChange={() => setAmendTarget(s)}
                        onWithdrawChange={() => void act(s, () => apiClient.withdrawAmendment(s.id), false)}
                        onWithdraw={() => void act(s, () => apiClient.voidSplit(s.id))}
                        onAskCancel={() => void act(s, () => apiClient.requestCancelSplit(s.id), false)}
                        onCancel={() => setConfirmCancel({ split: s, viaRequest: false })} />
                    ))}
                  </ul>
                </section>
              ))}
            </Card>
          </div>
        ))}
        <ShowMore total={shownBills.length} limit={billsShown} next={wholeDays(shownBills, billsShown + PAGE)} onMore={() => setBillLimit(billsShown + PAGE)} />
      </section>

      {/* What the accepted bills add up to */}
      <SplitInsights splits={insightSplits}
        partnerName={billFilter.partner ? labels.get(billFilter.partner) : undefined} partnerLabels={labels} />

      {/* Repeating bills: the ones I pay, and the ones a partner pays and splits with me */}
      {recurring.length > 0 && (
        <section aria-label={t('savings.splits.repeat.section', 'Repeating bills')} className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t('savings.splits.repeat.section', 'Repeating bills')}</h3>
            {/* What they come to for you, as a monthly figure, per currency. */}
            <p className="text-xs text-gray-600 dark:text-gray-400">
              {t('savings.splits.repeat.perMonth', 'Your share ≈ {{amount}} a month', {
                amount: Object.entries(recurring.reduce<Record<string, number>>((acc, r) => {
                  acc[r.currency] = (acc[r.currency] ?? 0) + perMonth(r.my_share, r.frequency);
                  return acc;
                }, {})).map(([cur, v]) => money(Math.round(v), cur)).join(' + '),
              })}
            </p>
          </div>
          {recurring.map((r) => {
            const mine = r.payer_is_me !== false;
            return (
            <Card key={r.id} padding="sm" className="flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <p className="text-sm font-semibold text-gray-900 dark:text-white break-words min-w-0">{r.description}</p>
                  <span className="text-xs font-medium px-1.5 py-0.5 rounded-full bg-primary-50 text-primary-800 dark:bg-primary-900/30 dark:text-primary-200">
                    {t(`savings.splits.repeat.every.${r.frequency}`, EVERY[r.frequency as RepeatFrequency] ?? r.frequency)}
                  </span>
                  {!mine && (
                    <span className="text-xs text-gray-600 dark:text-gray-400">
                      {t('savings.splits.repeat.theyPay', '{{name}} pays', { name: r.partner_name })}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-gray-600 dark:text-gray-400">
                  {t('savings.splits.repeat.shares', 'You {{mine}} · {{name}} {{theirs}} · next {{next}}', {
                    mine: money(r.my_share, r.currency), theirs: money(r.partner_share, r.currency),
                    name: r.partner_name, next: shortDate(r.next_occurrence, i18n?.language || 'en'),
                  })}
                </p>
              </div>
              <p className="shrink-0 text-sm font-semibold text-gray-900 dark:text-white tabular-nums">{money(r.total_amount, r.currency)}</p>
              {/* Only the payer stops a rule: it posts their expense. */}
              {!readOnly && mine && (
                <button type="button" disabled={busyId === r.id} onClick={() => setConfirmStop(r)}
                  className="shrink-0 min-h-[44px] px-3 rounded-lg text-sm font-medium text-error-700 dark:text-error-400 hover:bg-error-50 dark:hover:bg-error-900/20 disabled:opacity-50">
                  {t('savings.splits.repeat.stop', 'Stop')}
                </button>
              )}
            </Card>
            );
          })}
        </section>
      )}

      {/* Repayments */}
      {repayments.length > 0 && (
        <section aria-label={t('savings.splits.settle.history', 'Repayments')} className="space-y-2">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t('savings.splits.settle.history', 'Repayments')}</h3>
          <Card padding="none" clip>
          <ul className="divide-y divide-gray-100 dark:divide-gray-700">
          {repayments.slice(0, repaymentLimit).map((p) => (
            <li key={p.id} className="flex items-center gap-2 px-4 py-2">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-gray-900 dark:text-white">
                  {p.i_paid
                    ? t('savings.splits.settle.youPaid', 'You paid {{name}} {{amount}}', { name: p.partner_name, amount: money(p.amount, p.currency) })
                    : t('savings.splits.settle.theyPaid', '{{name}} paid you {{amount}}', { name: p.partner_name, amount: money(p.amount, p.currency) })}
                  {/* Confirmed is the normal case: only the others are named. */}
                  {p.status !== 'confirmed' && (
                    <span className={`ml-2 text-xs font-medium px-1.5 py-0.5 rounded-full ${SETTLEMENT_STYLE[p.status]}`}>
                      {t(`savings.splits.settle.status.${p.status}`, p.status)}
                    </span>
                  )}
                </p>
                <p className="text-xs text-gray-600 dark:text-gray-400">{shortDate(p.settled_on, i18n?.language || 'en')}{p.note ? ` · ${p.note}` : ''}</p>
              </div>
              {!readOnly && p.status === 'proposed' && p.created_by_me && (
                <button type="button" disabled={busyId === p.id} onClick={() => act(p, () => apiClient.voidSettlement(p.id), false)}
                  className="shrink-0 min-h-[44px] px-3 rounded-lg text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50">
                  {t('savings.splits.withdraw', 'Withdraw')}
                </button>
              )}
              {!readOnly && p.status === 'confirmed' && !p.i_paid && (
                <button type="button" disabled={busyId === p.id} onClick={() => act(p, () => apiClient.voidSettlement(p.id), false)}
                  className="shrink-0 min-h-[44px] px-3 rounded-lg text-sm font-medium text-error-700 dark:text-error-400 hover:bg-error-50 dark:hover:bg-error-900/20 disabled:opacity-50">
                  {t('savings.splits.settle.undo', 'Undo')}
                </button>
              )}
            </li>
          ))}
          </ul>
          </Card>
          <ShowMore total={repayments.length} limit={repaymentLimit} onMore={() => setRepaymentLimit((n) => n + PAGE)} />
        </section>
      )}

      <NewSplitModal isOpen={isNewOpen} onClose={() => setIsNewOpen(false)} onSuccess={() => void changed()} connections={connections} />
      <AmendSplitModal split={amendTarget} onClose={() => setAmendTarget(null)} onSuccess={() => void changed()} />
      <SettleUpModal target={settleTarget} onClose={() => setSettleTarget(null)} onSuccess={() => void repaid()} />
      <ConfirmDialog
        isOpen={confirmStop !== null}
        title={t('savings.splits.repeat.confirmTitle', 'Stop repeating “{{name}}”?', { name: confirmStop?.description ?? '' })}
        message={t('savings.splits.repeat.confirmMessage', 'No new bills will be added or split. Bills it already added stay as they are.')}
        confirmLabel={t('savings.splits.repeat.stop', 'Stop')}
        onCancel={() => setConfirmStop(null)}
        onConfirm={() => {
          const rule = confirmStop;
          setConfirmStop(null);
          if (rule) void act(rule, () => apiClient.stopRecurringSplit(rule.id), false);
        }}
      />
      <ConfirmDialog
        isOpen={confirmCancel !== null}
        title={t('savings.splits.confirmCancelTitle', 'Cancel this split?')}
        message={t('savings.splits.confirmCancelMessage', 'You’ll carry the whole bill again and {{name}}’s share is removed from their account.', { name: confirmCancel?.split.partner_name ?? '' })}
        confirmLabel={t('savings.splits.cancel', 'Cancel split')}
        onCancel={() => setConfirmCancel(null)}
        onConfirm={() => {
          const pending = confirmCancel;
          setConfirmCancel(null);
          if (!pending) return;
          const { split: s, viaRequest } = pending;
          void act(s, () => (viaRequest ? apiClient.respondToAmendment(s.id, 'accept') : apiClient.cancelSplit(s.id)));
        }}
      />
    </div>
  );
}

/** How many bills to show for `limit`: a day is never cut in two, or its total would not match its bills. */
function wholeDays(bills: SplitOut[], limit: number): number {
  let n = Math.min(limit, bills.length);
  while (n > 0 && bills[n]?.split_date === bills[n - 1].split_date) n += 1;
  return n;
}

/** What a day's accepted bills come to, to check against receipts. One bill says it itself. */
function DayTotal({ bills }: { bills: SplitOut[] }) {
  const { t } = useTranslation('common');
  const counted = accepted(bills);
  const onePartner = new Set(counted.map((s) => s.connection_id)).size === 1;
  return currenciesByUse(bills).map((currency) => {
    const day = summarize(bills, currency, null);
    if (day.count < 2) return null;
    return (
      <p key={currency} className="tabular-nums text-gray-600 dark:text-gray-400">
        {counted.length === bills.length
          ? t('savings.splits.dayTotal', '{{n}} bills · {{total}}', { n: day.count, total: money(day.total, currency) })
          : t('savings.splits.dayTotalAccepted', '{{n}} accepted · {{total}}', { n: day.count, total: money(day.total, currency) })}
        {onePartner && ` · ${t('savings.splits.shares', 'you {{mine}} / {{name}} {{theirs}}', {
          mine: money(day.mine, currency), theirs: money(day.partner, currency), name: counted[0].partner_name,
        })}`}
      </p>
    );
  });
}

/** "Show 10 more (23 left)" under a list cut at `limit` rows; nothing when all are shown. */
function ShowMore({ total, limit, next = Math.min(total, limit + PAGE), onMore }: { total: number; limit: number; next?: number; onMore: () => void }) {
  const { t } = useTranslation('common');
  const left = total - limit;
  if (left <= 0) return null;
  return (
    <button type="button" onClick={onMore}
      className="w-full min-h-[44px] rounded-lg text-sm font-medium text-primary-700 dark:text-primary-300 hover:bg-primary-50 dark:hover:bg-primary-900/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500">
      {t('savings.splits.showMore', 'Show {{count}} more ({{left}} left)', { count: next - limit, left })}
    </button>
  );
}
