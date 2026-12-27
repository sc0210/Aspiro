'use client';

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { ROW_SEGMENT, ROW_SEGMENTED, SEGMENT, SEGMENT_OFF, SEGMENT_ON } from '@/components/transactions/TransactionFormFields';
import { usePrivacy } from '@/contexts/PrivacyContext';
import { useDeposits, useSettleDeposit } from '@/hooks/useDeposits';
import { useGoals } from '@/hooks/useGoals';
import { daysTo, plusMonths } from '@/lib/deposits/days';
import { businessToday } from '@/lib/portfolio/businessDate';
import { serverMessage } from '@/lib/serverMessage';
import type { Deposit } from '@/services/transactionService';
import { cn } from '@/utils/cn';
import { formatCashAmount } from '@/utils/formatters';

/** From this many days before it matures, a deposit's row stands out (the bell tells of it then too). */
const SOON_DAYS = 7;

/**
 * Fixed deposits by the day they mature, each settled here: back to Life with
 * its interest, or renewed. Nothing without one.
 */
export function DepositsCard() {
  const { t } = useTranslation('goals');
  const { data: deposits } = useDeposits();
  const { data: goals = [] } = useGoals();
  const { isValueVisible } = usePrivacy();
  const [openId, setOpenId] = useState<string | null>(null);
  if (!deposits?.length) return null;

  const today = businessToday();
  return (
    <section id="deposits" aria-labelledby="deposits-title" className="scroll-mt-20">
      <Card padding="md" radius="xl" shadow="none">
        <h2 id="deposits-title" className="text-base font-semibold text-gray-900 dark:text-white">{t('goals:maturity.title')}</h2>
        <ul className="mt-1 divide-y divide-gray-200 dark:divide-gray-700">
          {deposits.map((d) => {
            const days = daysTo(d.maturesOn, today);
            const goal = goals.find((g) => g.id === d.goalId);
            const isOpen = openId === d.id;
            return (
              <li key={d.id} className="py-3">
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-gray-900 dark:text-white">
                      {d.description}{goal && <span className="font-normal text-gray-500 dark:text-gray-400"> · {goal.title}</span>}
                    </p>
                    <p className={cn('text-xs tabular-nums', days <= SOON_DAYS
                      ? 'font-medium text-amber-700 dark:text-amber-400' : 'text-gray-500 dark:text-gray-400')}>
                      {d.maturesOn} · {days > 0 ? t('goals:maturity.inDays', { days }) : t('goals:maturity.matured')}
                    </p>
                  </div>
                  <span className="shrink-0 text-sm font-semibold tabular-nums text-gray-900 dark:text-white">
                    {isValueVisible ? formatCashAmount(d.amount, d.currency) : '•••••'}
                  </span>
                  <Button
                    size="sm"
                    variant={days <= SOON_DAYS ? 'primary' : 'outline'}
                    aria-expanded={isOpen}
                    aria-label={t('goals:maturity.settleFor', { name: d.description })}
                    onClick={() => setOpenId(isOpen ? null : d.id)}
                  >
                    {t('goals:maturity.settle')}
                  </Button>
                </div>
                {isOpen && <Settle deposit={d} today={today} onDone={() => setOpenId(null)} />}
              </li>
            );
          })}
        </ul>
      </Card>
    </section>
  );
}

function Settle({ deposit, today, onDone }: { deposit: Deposit; today: string; onDone: () => void }) {
  const { t } = useTranslation('goals');
  const settle = useSettleDeposit();
  const [renew, setRenew] = useState(false);
  const [interest, setInterest] = useState('');
  // Entered late, it still came back the day it matured; broken early, today.
  const [day, setDay] = useState(deposit.maturesOn < today ? deposit.maturesOn : today);
  const [renewTo, setRenewTo] = useState(plusMonths(deposit.maturesOn, 12));

  const save = () => settle.mutate(
    renew ? { id: deposit.id, renewTo } : { id: deposit.id, back: day, interest: Number(interest) || 0 },
    {
      onSuccess: () => { toast.success(t(renew ? 'goals:maturity.renewed' : 'goals:maturity.returned')); onDone(); },
      onError: (error) => toast.error(serverMessage(error, t('goals:maturity.failed'))),
    },
  );

  return (
    <div className="mt-3 space-y-3 rounded-xl bg-gray-50 p-3 dark:bg-gray-900/50">
      <div role="group" aria-label={t('goals:maturity.settle')} className={ROW_SEGMENTED}>
        {[false, true].map((on) => (
          <button key={String(on)} type="button" aria-pressed={renew === on} onClick={() => setRenew(on)}
            className={cn(SEGMENT, ROW_SEGMENT, renew === on ? SEGMENT_ON : SEGMENT_OFF)}>
            {t(on ? 'goals:maturity.renew' : 'goals:maturity.back')}
          </button>
        ))}
      </div>
      {renew ? (
        <Input type="date" label={t('goals:maturity.renewTo')} value={renewTo} min={deposit.maturesOn}
          onChange={(e) => setRenewTo(e.target.value)} helpText={t('goals:maturity.renewHint')} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <Input type="date" label={t('goals:maturity.backOn')} value={day} min={deposit.transactionDate}
            onChange={(e) => setDay(e.target.value)} />
          <Input label={t('goals:maturity.interest', { currency: deposit.currency })} value={interest} onValueChange={setInterest}
            helpText={t('goals:maturity.interestHint')} />
        </div>
      )}
      <Button size="sm" fullWidth onClick={save} isLoading={settle.isPending} disabled={settle.isPending || !(renew ? renewTo : day)}>
        {t(renew ? 'goals:maturity.renew' : 'goals:maturity.back')}
      </Button>
    </div>
  );
}
