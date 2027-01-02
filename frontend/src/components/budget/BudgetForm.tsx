'use client';

import { useState } from 'react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { AmountInput } from '@/components/ui/AmountInput';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { CATEGORIES, SUBCATEGORIES } from '@/components/transactions/TransactionFormFields';
import { usePrivacy } from '@/contexts/PrivacyContext';
import { useBudgetActions } from '@/hooks/useBudget';
import { BUDGET_GROUPS, budgetGroupOf, followsLabel, sameSpending } from '@/lib/budget/groups';
import { serverMessage } from '@/lib/serverMessage';
import { categoryLabel, subcategoryLabel } from '@/lib/transactions/categoryLabel';
import type { BudgetKind, BudgetOverview } from '@/services/budgetService';
import { cn } from '@/utils/cn';
import { formatMoney } from '@/utils/formatters';

export interface BudgetDraft {
  id?: string;
  kind: BudgetKind;
  name: string;
  amount: string;
  category: string;
  subcategory: string;
  tag: string;
  isPriority: boolean;
  fromSavings: boolean;
  /** The whole category this saved line takes now, if it follows one. */
  was?: string;
}

const FIELD = 'w-full h-11 rounded-xl border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 px-3 text-base sm:text-sm text-gray-900 dark:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500';
const LABEL = 'block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1';
const HINT = 'mt-1 text-xs text-gray-500 dark:text-gray-400';
/** Categories that are a whole group by themselves: offered once, as the group. */
const WHOLE_GROUP = new Set(BUDGET_GROUPS.filter((g) => g.categories.length === 1).map((g) => g.categories[0]));
/** The select's value for "a tag instead of a category". */
const BY_TAG = '#';
/** The same limit for the other period. */
const convert = (amount: string, from: BudgetKind, to: BudgetKind) =>
  (from === to ? amount : String(Math.round(to === 'year' ? Number(amount) * 12 : Number(amount) / 12) || ''));

export function BudgetForm({ initial, overview: o, onClose }: { initial: BudgetDraft; overview: BudgetOverview; onClose: () => void }) {
  const { t } = useTranslation(['common', 'transactions']);
  const { isValueVisible } = usePrivacy();
  const { save, remove } = useBudgetActions();
  const [draft, setDraft] = useState(initial);
  const [follows, setFollows] = useState(initial.tag ? BY_TAG : initial.category ? `${initial.category}|${initial.subcategory}` : '');
  // The amount as it was typed, saved or suggested, and for which period: every other figure is worked out from it.
  const [entered, setEntered] = useState({ amount: initial.amount, kind: initial.kind, suggested: !initial.id });
  // Unset until ticked or cleared: until then they are the saved line's, or those of the one a new line replaces.
  const [priority, setPriority] = useState<boolean>();
  const [savings, setSavings] = useState<boolean>();
  const [removing, setRemoving] = useState(false);
  const set = (patch: Partial<BudgetDraft>) => setDraft((d) => ({ ...d, ...patch }));

  const single = draft.kind === 'income' || draft.kind === 'invest';
  const byTag = draft.kind === 'total' || follows === BY_TAG;
  const amount = Number(draft.amount);
  const valid = amount >= 1 && (single || (draft.name.trim() !== '' && (byTag ? draft.tag.trim() !== '' : follows !== '')));
  const periodic = draft.kind === 'month' || draft.kind === 'year';
  // Spending has one limit: a new line on what another follows takes that one's place.
  const lineOn = (category: string, subcategory: string, tag: string) => (periodic && !draft.id && (category || tag)
    ? o.lines.find((l) => l.kind !== 'total' && sameSpending(l, { category, subcategory: subcategory || null, tag })) : undefined);
  const taken = lineOn(draft.category, draft.subcategory, byTag ? draft.tag.trim() : '');
  const isPriority = priority ?? (draft.id ? initial.isPriority : taken?.is_priority) ?? false;
  const fromSavings = savings ?? (draft.id ? initial.fromSavings : taken?.from_savings) ?? false;
  // What this amount could be compared with; a detail has no figure of its own.
  const usualOf = (category: string, subcategory: string, kind = draft.kind) => {
    if (!category || subcategory) return undefined;
    const [each, whole] = kind === 'year' ? [o.past_year, o.past_year_whole] : [o.typical, o.typical_whole];
    // Widened from a category to its group: the group then covers what that category's line takes now too.
    const widened = [initial.was, lineOn(category, '', '')?.category].some((was) => was && was !== category && budgetGroupOf(was) === category);
    return (widened ? whole : each)[category] || undefined;
  };
  const usual = draft.kind === 'income' ? o.typical_income : periodic && !byTag ? usualOf(draft.category, draft.subcategory) : undefined;

  const pick = (value: string) => {
    setFollows(value);
    const [category, subcategory = ''] = value === BY_TAG ? ['', ''] : value.split('|');
    const label = (c: string, s: string) => (s ? subcategoryLabel(s, t) : followsLabel(c, t));
    // A name nobody typed follows the choice.
    const auto = draft.name === '' || draft.name === label(draft.category, draft.subcategory);
    // Opened to widen a limit: any other choice is a new line, and that limit stays as it is.
    const widening = !!initial.id && !!initial.was && initial.was !== initial.category;
    const back = widening && category === initial.category;
    const next = back ? { amount: initial.amount, kind: initial.kind, suggested: false }
      // An amount that was only suggested, or that is the other limit's, follows the choice too.
      : (draft.id ? widening : entered.suggested) ? { amount: String(Math.round(usualOf(category, subcategory) ?? 0) || ''), kind: draft.kind, suggested: true }
        : entered;
    setEntered(next);
    set({
      category, subcategory, tag: '', ...(auto ? { name: label(category, subcategory) } : {}),
      ...(widening ? { id: back ? initial.id : undefined } : {}),
      amount: convert(next.amount, next.kind, draft.kind),
    });
  };

  const setPeriod = (kind: 'month' | 'year') => {
    const suggestion = entered.suggested && usualOf(draft.category, draft.subcategory, kind);
    const next = suggestion ? { amount: String(Math.round(suggestion)), kind, suggested: true } : entered;
    setEntered(next);
    set({ kind, amount: convert(next.amount, next.kind, kind) });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    try {
      await save.mutateAsync({
        id: draft.id ?? taken?.id,
        body: {
          kind: draft.kind, amount, name: draft.name.trim(), is_priority: isPriority, from_savings: fromSavings && draft.kind === 'month',
          category: byTag ? null : draft.category || null, subcategory: byTag ? null : draft.subcategory || null,
          tag: byTag ? draft.tag.trim() : null,
        },
      });
      onClose();
    } catch (error) {
      toast.error(serverMessage(error, t('budget.saveFailed')));
    }
  };
  const drop = async () => {
    try {
      await remove.mutateAsync(draft.id!);
      onClose();
    } catch (error) {
      toast.error(serverMessage(error, t('budget.saveFailed')));
    }
  };

  return (
    <Modal isOpen onClose={onClose} closeOnOverlay={false} size="sm" title={t(`budget.form.${draft.kind}`)}
      footer={
        <div className="flex items-center justify-between gap-2">
          {draft.id ? (
            <Button type="button" variant="ghost" disabled={remove.isPending} className="text-error-700 dark:text-error-400"
              onClick={() => (removing ? void drop() : setRemoving(true))}>
              {t(removing ? 'budget.form.confirmRemove' : 'budget.form.remove')}
            </Button>
          ) : <span />}
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" form="budget-form" variant="primary" disabled={!valid || save.isPending}>{t('budget.form.save')}</Button>
          </div>
        </div>
      }>
      <form id="budget-form" onSubmit={submit} className="space-y-4">
        {periodic && (
          <fieldset>
            <legend className={LABEL}>{t('budget.form.period')}</legend>
            <div className="flex rounded-xl bg-gray-100 p-1 dark:bg-gray-900">
              {(['month', 'year'] as const).map((k) => (
                <label key={k} className={cn('flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-lg text-sm font-medium has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary-500',
                  draft.kind === k ? 'bg-white text-gray-900 shadow-sm dark:bg-gray-700 dark:text-white' : 'text-gray-600 dark:text-gray-400')}>
                  <input type="radio" name="budget-period" className="sr-only" checked={draft.kind === k} onChange={() => setPeriod(k)} />
                  {t(`budget.form.per.${k}`)}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {periodic && (
          <div>
            <label htmlFor="budget-follows" className={LABEL}>{t('budget.form.follows')}</label>
            <select id="budget-follows" data-autofocus className={FIELD} value={follows} onChange={(e) => pick(e.target.value)}>
              <option value="" disabled>{t('budget.form.choose')}</option>
              <optgroup label={t('budget.form.groups')}>
                {BUDGET_GROUPS.map((g) => (
                  <option key={g.value} value={`${g.value}|`}>
                    {`${g.icon} ${followsLabel(g.value, t)}${g.categories.length > 1 ? ` (${g.categories.map((c) => categoryLabel(c, t)).join(t('budget.and'))})` : ''}`}
                  </option>
                ))}
              </optgroup>
              <optgroup label={t('budget.form.details')}>
                {CATEGORIES.expense.map((c) => [
                  (!WHOLE_GROUP.has(c.value) || c.value === initial.category) && (
                    <option key={c.value} value={`${c.value}|`}>{c.icon} {categoryLabel(c.value, t)}</option>
                  ),
                  ...(SUBCATEGORIES[c.value] ?? []).map((d) => (
                    <option key={`${c.value}|${d.value}`} value={`${c.value}|${d.value}`}>{d.icon} {categoryLabel(c.value, t)} · {subcategoryLabel(d.value, t)}</option>
                  )),
                ])}
              </optgroup>
              <option value={BY_TAG}># {t('budget.form.byTag')}</option>
            </select>
          </div>
        )}
        {!single && byTag && (
          <div>
            <label htmlFor="budget-tag" className={LABEL}>{t('budget.form.tag')}</label>
            <input id="budget-tag" className={FIELD} value={draft.tag} maxLength={50} onChange={(e) => set({ tag: e.target.value })} />
            <p className={HINT}>{t(draft.kind === 'total' ? 'budget.form.tagHintTotal' : 'budget.form.tagHint')}</p>
          </div>
        )}
        {!single && (
          <div>
            <label htmlFor="budget-name" className={LABEL}>{t('budget.form.name')}</label>
            <input id="budget-name" className={FIELD} value={draft.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} />
          </div>
        )}
        <div>
          <label htmlFor="budget-amount" className={LABEL}>{t(draft.kind === 'total' ? 'budget.form.amountTotal' : draft.kind === 'year' ? 'budget.form.amountYear' : 'budget.form.amount')}</label>
          <AmountInput id="budget-amount" className={cn(FIELD, 'tabular-nums')} value={draft.amount} decimals={0} onValueChange={(v) => { set({ amount: v }); setEntered({ amount: v, kind: draft.kind, suggested: false }); }} />
          {!!usual && <p className={HINT}>{t(draft.kind === 'year' ? 'budget.form.pastYear' : draft.kind === 'income' ? 'budget.form.usualIncome' : 'budget.form.usual', { amount: isValueVisible ? formatMoney(Math.round(usual), 'TWD') : '••••' })}</p>}
        </div>
        {taken && (
          <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-900/20 dark:text-amber-300">
            {t(`budget.form.replaces.${taken.kind}`, { name: taken.name, amount: isValueVisible ? formatMoney(taken.amount, 'TWD') : '••••' })}
          </p>
        )}
        {periodic && (
          <label className="flex min-h-11 items-start gap-3 text-sm text-gray-900 dark:text-white">
            <input type="checkbox" checked={isPriority} onChange={(e) => setPriority(e.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 rounded border-gray-300 text-primary-600 focus-visible:ring-2 focus-visible:ring-primary-500" />
            <span>{t('budget.priority')}<span className="block text-xs text-gray-500 dark:text-gray-400">{t('budget.form.priorityHint')}</span></span>
          </label>
        )}
        {draft.kind === 'month' && (
          <label className="flex min-h-11 items-start gap-3 text-sm text-gray-900 dark:text-white">
            <input type="checkbox" checked={fromSavings} onChange={(e) => setSavings(e.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 rounded border-gray-300 text-primary-600 focus-visible:ring-2 focus-visible:ring-primary-500" />
            <span>{t('budget.form.paidFromSavings')}<span className="block text-xs text-gray-500 dark:text-gray-400">{t('budget.form.paidFromSavingsHint')}</span></span>
          </label>
        )}
      </form>
    </Modal>
  );
}
