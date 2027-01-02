'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PencilSquareIcon, PlusIcon } from '@heroicons/react/24/outline';
import { StarIcon } from '@heroicons/react/24/solid';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DemoNotice } from '@/components/ui/DemoNotice';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { QueryErrorCard } from '@/components/ui/QueryErrorCard';
import { usePrivacy } from '@/contexts/PrivacyContext';
import { useAppMode } from '@/hooks/useAppMode';
import { useBudget } from '@/hooks/useBudget';
import { useIsWide } from '@/hooks/useMediaQuery';
import { BUDGET_GROUPS, OTHER_GROUP, followsLabel, openCategories } from '@/lib/budget/groups';
import { lineState, readPlan, type LineState } from '@/lib/budget/plan';
import { categoryLabel, subcategoryLabel } from '@/lib/transactions/categoryLabel';
import type { BudgetLine } from '@/services/budgetService';
import { cn } from '@/utils/cn';
import { formatMoney } from '@/utils/formatters';
import { BudgetForm, type BudgetDraft } from './BudgetForm';
import { GroupHistory, LineHistory } from './BudgetHistory';

// Recharts loads only where the chart is shown.
const SpendingPace = dynamic(() => import('./SpendingPace'), { ssr: false, loading: () => <div className="h-64" /> });

const HEADING = 'text-base font-semibold text-gray-900 dark:text-white';
const MUTED = 'text-sm text-gray-500 dark:text-gray-400';
const BAR: Record<LineState, string> = { ok: 'bg-primary-500', near: 'bg-amber-500', over: 'bg-error-500' };
const STATE_TEXT: Record<LineState, string> = {
  ok: 'text-gray-500 dark:text-gray-400', near: 'text-amber-700 dark:text-amber-400', over: 'text-error-700 dark:text-error-400',
};

/** What is left of the month, the limits that matter, and what the plan does to savings in a year. */
export function BudgetPage() {
  const { t } = useTranslation(['common', 'transactions']);
  const { isDemo } = useAppMode();
  const { isValueVisible } = usePrivacy();
  const query = useBudget();
  const wide = useIsWide();
  const [draft, setDraft] = useState<BudgetDraft | null>(null);

  // A failed refresh keeps what is shown, and a form being filled in.
  if (query.isError && !query.data) return <QueryErrorCard onRetry={() => void query.refetch()} />;
  if (!query.data || wide === null) return <div className="flex justify-center py-10"><LoadingSpinner /></div>;

  const o = query.data;
  const plan = readPlan(o);
  const money = (v: number) => (isValueVisible ? formatMoney(Math.round(v), 'TWD') : '••••');
  const months = o.lines.filter((l) => l.kind === 'month');
  const fromIncome = months.filter((l) => !l.from_savings);
  const reserved = months.filter((l) => l.from_savings);
  const years = o.lines.filter((l) => l.kind === 'year');
  const totals = o.lines.filter((l) => l.kind === 'total');
  const editLine = (l: BudgetLine) => setDraft({
    id: l.id, kind: l.kind, name: l.name, amount: String(l.amount), category: l.category ?? '', subcategory: l.subcategory ?? '',
    tag: l.tag ?? '', isPriority: l.is_priority, fromSavings: l.from_savings, was: l.subcategory ? undefined : l.category ?? undefined,
  });
  const start = (kind: BudgetDraft['kind'], amount?: number | null, id?: string | null) => setDraft({
    id: id ?? undefined, kind, name: '', amount: amount ? String(Math.round(amount)) : '', category: '', subcategory: '', tag: '', isPriority: false, fromSavings: false,
  });
  const limited = [...months, ...years].filter((l) => l.category && !l.subcategory);
  // Each group without a limit. One limit inside it (rent, in housing) is widened to the group; "other" holds
  // unrelated things and several limits leave no telling which, so there a new line takes the rest.
  const open = isDemo ? [] : BUDGET_GROUPS.flatMap((g) => {
    const rest = openCategories(g, limited.map((l) => l.category!));
    if (rest.length === 0) return [];
    const inside = limited.filter((l) => g.categories.includes(l.category!));
    const widen = inside.length === 1 && inside[0].kind === 'month' && g.value !== OTHER_GROUP ? inside[0] : null;
    const name = followsLabel(g.value, t);
    return [{
      ...g, name, widen, usual: (widen ? o.typical_whole : o.typical)[g.value] ?? 0,
      // A category named like its group says nothing more.
      contents: (widen ? g.categories : rest).map((c) => categoryLabel(c, t)).filter((label) => label !== name),
    }];
  });
  const edit = isDemo ? undefined : editLine;
  const hasPast = o.past_months.length > 0;

  const hero = (
    <Card className="space-y-4 self-stretch">
      <div>
        <h2 className={MUTED}>{t(plan.left < 0 ? 'budget.short' : 'budget.left')}</h2>
        <p className={cn('text-3xl font-bold tabular-nums', plan.left < 0 ? 'text-amber-700 dark:text-amber-400' : 'text-gray-900 dark:text-white')}>
          {money(Math.abs(plan.left))}
        </p>
      </div>
      {plan.left < 0 && (
        <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-900/20 dark:text-amber-300">
          {t('budget.shortHint')}
          {plan.trim.length > 0 && ` ${t('budget.trim', { names: plan.trim.map((l) => l.name).join(t('budget.and')) })}`}
        </p>
      )}
      {plan.incomeAbove > 0 && (
        <p role="status" className="text-sm text-amber-800 dark:text-amber-300">
          {t('budget.incomeAbove', { usual: money(o.typical_income), gap: money(plan.incomeAbove) })}
        </p>
      )}
      <dl className="space-y-1.5 text-sm text-gray-700 dark:text-gray-300">
        <Row label={t(o.income === null ? 'budget.incomeUsual' : 'budget.income')} value={money(plan.income)}
          action={isDemo ? undefined : { label: t('budget.editIncome'), run: () => start('income', plan.income, o.income_id) }} />
        <Row label={t('budget.planned')} value={`−${money(plan.planned)}`} />
        {plan.setAside > 0 && <Row label={t('budget.setAside')} value={`−${money(plan.setAside)}`} />}
        {o.year_over > 0 && <Row label={t('budget.yearOver')} value={`−${money(o.year_over)}`} />}
        <Row label={t('budget.other')} value={`−${money(o.other_spent)}`} />
      </dl>
    </Card>
  );
  const monthly = (
    <Card className="space-y-3">
      <Head title={t('budget.monthly')} hint={t('budget.monthlyHint')} add={isDemo ? undefined : () => start('month')} addLabel={t('budget.add')} />
      {fromIncome.length > 0 && (
        <ul className="divide-y divide-gray-100 dark:divide-gray-700">
          {fromIncome.map((l) => <Line key={l.id} line={l} money={money} onEdit={edit} withHistory={!!wide && hasPast} />)}
        </ul>
      )}
      {open.length > 0 && (
        <div>
          <h3 className="text-sm font-medium text-gray-700 dark:text-gray-300">{t('budget.open')}</h3>
          <ul className="divide-y divide-gray-100 dark:divide-gray-700">
            {open.map((g) => {
              const usual = Math.round(g.usual);
              return (
                <li key={g.value}>
                  <button type="button" onClick={() => setDraft(g.widen ? {
                    id: g.widen.id, kind: 'month', amount: String(g.widen.amount), category: g.value, subcategory: '', tag: '', isPriority: g.widen.is_priority, fromSavings: g.widen.from_savings,
                    // A name the user typed stays.
                    name: g.widen.name === categoryLabel(g.widen.category, t) ? g.name : g.widen.name, was: g.widen.category!,
                  } : {
                    kind: 'month', name: g.name, amount: usual ? String(usual) : '', category: g.value, subcategory: '', tag: '', isPriority: false, fromSavings: false,
                  })} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg py-2 text-left text-sm hover:bg-gray-50 dark:hover:bg-gray-700/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500">
                    <span className="min-w-0">
                      <span className="font-medium text-gray-900 dark:text-white"><span aria-hidden="true">{g.icon} </span>{g.name}</span>
                      {g.contents.length > 0 && <span className="ml-2 text-xs text-gray-500 dark:text-gray-400">{g.contents.join(t('budget.and'))}</span>}
                      {g.widen && <span className="block text-xs text-gray-500 dark:text-gray-400">{t('budget.widens', { name: g.widen.name })}</span>}
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5 tabular-nums text-gray-500 dark:text-gray-400">
                      {usual > 0 && t('budget.usual', { amount: money(usual) })}
                      <PlusIcon className="h-4 w-4" aria-hidden="true" />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Card>
  );
  const yearly = (
    <Card className="space-y-3">
      <Head title={t('budget.yearly', { year: o.month.slice(0, 4) || new Date().getFullYear() })} hint={t('budget.yearlyHint')} add={isDemo ? undefined : () => start('year')} addLabel={t('budget.addYearly')} />
      {years.length > 0 && (
        <ul className="divide-y divide-gray-100 dark:divide-gray-700">
          {years.map((l) => <Line key={l.id} line={l} money={money} onEdit={edit} />)}
        </ul>
      )}
    </Card>
  );
  const savings = (
    <Card className="space-y-3">
      <Head title={t('budget.fromSavings')} hint={t('budget.fromSavingsHint')} add={isDemo ? undefined : () => start('total')} addLabel={t('budget.addTotal')} />
      <dl className="text-sm text-gray-700 dark:text-gray-300">
        <Row label={t('budget.invest')}
          value={o.invest === null ? t('budget.notSet') : t('budget.investValue', { done: money(o.invested), amount: money(o.invest) })}
          action={isDemo ? undefined : { label: t('budget.editInvest'), run: () => start('invest', o.invest, o.invest_id) }} />
      </dl>
      {reserved.length + totals.length > 0 && (
        <ul className="divide-y divide-gray-100 border-t border-gray-100 dark:divide-gray-700 dark:border-gray-700">
          {[...reserved, ...totals].map((l) => <Line key={l.id} line={l} money={money} onEdit={edit} />)}
        </ul>
      )}
    </Card>
  );
  const year = (
    <Card className="space-y-3">
      <h2 className={HEADING}>{t('budget.year')}</h2>
      <dl className="space-y-1.5 text-sm text-gray-700 dark:text-gray-300">
        <Row label={t('budget.cashNow')} value={money(o.cash)} />
        <Row label={t('budget.yearMonths')} value={`${plan.monthly < 0 ? '−' : '+'}${money(Math.abs(plan.monthly) * 12)}`} />
        {plan.plansLeft > 0 && <Row label={t('budget.yearPlans')} value={`−${money(plan.plansLeft)}`} />}
        <Row strong label={t('budget.cashThen')} value={`${plan.cashInAYear < 0 ? '−' : ''}${money(Math.abs(plan.cashInAYear))}`} />
      </dl>
      {plan.cashInAYear < 0 && <p role="alert" className="text-sm text-error-700 dark:text-error-400">{t('budget.yearShort')}</p>}
      <p className={MUTED}>{t('budget.yearHint')}</p>
    </Card>
  );
  // A plan's month: every monthly limit, and what usually goes unfollowed.
  const plannedMonth = months.reduce((sum, l) => sum + l.amount, 0) + o.typical_other;
  const soFar = o.daily[o.daily.length - 1] ?? 0;
  const ahead = Math.round(soFar - (o.daily_usual[o.daily.length - 1] ?? 0));

  return (
    <>
      {isDemo && <DemoNotice>{t('budget.demo')}</DemoNotice>}

      {!wide ? <>{hero}{monthly}{yearly}{savings}{year}</> : (
        <div className="grid grid-cols-3 items-start gap-4">
          {hasPast ? (
            <>
              {hero}
              <Card className="col-span-2 space-y-3 self-stretch">
                <div>
                  <h2 className={HEADING}>{t('budget.pace.title')}</h2>
                  <p className="text-sm text-gray-700 dark:text-gray-300">
                    {t(ahead > 0 ? 'budget.pace.more' : ahead < 0 ? 'budget.pace.less' : 'budget.pace.same', { day: o.daily.length, amount: money(soFar), diff: money(Math.abs(ahead)) })}
                  </p>
                  <p className={MUTED}>{t('budget.pace.hint', { amount: money(plannedMonth) })}</p>
                </div>
                <SpendingPace daily={o.daily} usual={o.daily_usual} planned={plannedMonth} money={money} visible={isValueVisible} />
              </Card>
            </>
          ) : <div className="col-span-3">{hero}</div>}
          <div className="col-span-2">{monthly}</div>
          <div className="space-y-4">{yearly}{savings}{year}</div>
          {hasPast && <GroupHistory overview={o} money={money} />}
        </div>
      )}

      {draft && <BudgetForm key={draft.id ?? draft.kind} initial={draft} overview={o} onClose={() => setDraft(null)} />}
    </>
  );
}

function Head({ title, hint, add, addLabel }: { title: string; hint: string; add?: () => void; addLabel: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className={HEADING}>{title}</h2>
        <p className={MUTED}>{hint}</p>
      </div>
      {add && (
        <Button type="button" variant="outline" className="min-h-11 shrink-0 gap-1.5" onClick={add}>
          <PlusIcon className="h-4 w-4" aria-hidden="true" />{addLabel}
        </Button>
      )}
    </div>
  );
}

function Row({ label, value, strong = false, action }: { label: string; value: string; strong?: boolean; action?: { label: string; run: () => void } }) {
  return (
    <div className={cn('flex items-center justify-between gap-3', strong && 'border-t border-gray-200 pt-2 font-semibold text-gray-900 dark:border-gray-700 dark:text-white')}>
      <dt className="flex min-w-0 items-center">
        {label}
        {action && (
          <button type="button" onClick={action.run} aria-label={action.label}
            className="-my-2 ml-1 grid h-11 w-11 shrink-0 place-items-center rounded-lg text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500">
            <PencilSquareIcon className="h-4 w-4" />
          </button>
        )}
      </dt>
      <dd className="shrink-0 tabular-nums">{value}</dd>
    </div>
  );
}

function Line({ line, money, onEdit, withHistory = false }: {
  line: BudgetLine; money: (v: number) => string; onEdit?: (l: BudgetLine) => void; withHistory?: boolean;
}) {
  const { t } = useTranslation(['common', 'transactions']);
  const state = lineState(line);
  const percent = Math.min(100, Math.round((line.spent / line.amount) * 100));
  const follows = line.tag ? `#${line.tag}` : line.subcategory ? subcategoryLabel(line.subcategory, t) : followsLabel(line.category, t);
  const figures = (
    <>
      <span className="flex items-baseline justify-between gap-3 text-sm">
        <span className="flex min-w-0 items-center gap-1.5 font-medium text-gray-900 dark:text-white">
          {line.is_priority && <><StarIcon className="h-4 w-4 shrink-0 text-amber-500" /><span className="sr-only">{t('budget.priority')}</span></>}
          <span className="truncate">{line.name}</span>
          {follows !== line.name && <span className="truncate text-xs font-normal text-gray-500 dark:text-gray-400">{follows}</span>}
        </span>
        <span className="shrink-0 tabular-nums text-gray-700 dark:text-gray-300">{money(line.spent)} / {money(line.amount)}</span>
      </span>
      <span className="mt-2 block h-2 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700" aria-hidden="true">
        <span className={cn('block h-full rounded-full', BAR[state])} style={{ width: `${percent}%` }} />
      </span>
      <span className={cn('mt-1 block text-xs', STATE_TEXT[state])}>
        {t(state === 'over' ? 'budget.over' : state === 'near' ? 'budget.near' : 'budget.room', { amount: money(Math.abs(line.amount - line.spent)) })}
      </span>
    </>
  );
  const body = withHistory
    ? <span className="flex items-center gap-6"><span className="block min-w-0 flex-1">{figures}</span><LineHistory line={line} money={money} /></span>
    : figures;
  const box = 'block w-full rounded-lg py-3 text-left';
  return (
    <li>
      {onEdit
        ? <button type="button" onClick={() => onEdit(line)} className={cn(box, 'hover:bg-gray-50 dark:hover:bg-gray-700/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500')}>{body}</button>
        : <div className={box}>{body}</div>}
    </li>
  );
}
