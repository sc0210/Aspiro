'use client';

import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDownIcon } from '@heroicons/react/24/outline';
import { cn } from '@/utils/cn';
import type { SplitOut } from '@/shared/types';
import { money, shortDate, STATUS_STYLE } from './sharedBillFormat';

interface SharedBillRowProps {
  split: SplitOut;
  /** Still owing on this bill; undefined when it owes nothing by itself (unanswered, declined, no share). */
  left: number | undefined;
  /** Named on bills I paid, where there is more than one partner to tell apart. */
  partnerLabel?: string;
  readOnly: boolean;
  busy: boolean;
  onChange: () => void;
  onWithdrawChange: () => void;
  onWithdraw: () => void;
  onAskCancel: () => void;
  onCancel: () => void;
}

const QUIET = 'text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700';
const DANGER = 'text-error-700 dark:text-error-400 hover:bg-error-50 dark:hover:bg-error-900/20';

/**
 * One shared bill: what it was and who paid on the left, the total and what is
 * still owed on the right. On a phone or tablet the shares and the actions open on a tap;
 * from lg up they always show.
 */
export default function SharedBillRow({
  split: s, left, partnerLabel, readOnly, busy, onChange, onWithdrawChange, onWithdraw, onAskCancel, onCancel,
}: SharedBillRowProps) {
  const { t, i18n } = useTranslation(['common', 'transactions']);
  const [open, setOpen] = useState(false);
  const detailId = useId();
  const share = s.payer_is_me ? s.partner_share : s.my_share;
  const change = s.pending_amendment?.proposed_by_me ? s.pending_amendment : null;

  const action = (label: string, onClick: () => void, tone: string) => (
    <button type="button" disabled={busy} onClick={onClick}
      className={cn('min-h-[44px] px-3 rounded-lg text-sm font-medium disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500', tone)}>
      {label}
    </button>
  );

  return (
    <li className={cn('px-4 py-3 lg:flex lg:items-center lg:gap-3', left === 0 && 'bg-gray-50 dark:bg-gray-800/60')}>
      <div className="relative flex items-start gap-3 lg:flex-1 lg:min-w-0">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-gray-900 dark:text-white truncate">{s.description}</p>
          <p className="mt-0.5 text-xs text-gray-600 dark:text-gray-400">
            {shortDate(s.split_date, i18n?.language || 'en')}
            {s.category_name ? ` · ${t(`transactions:form.categories.${s.category_name}`, s.category_name)}` : ''}
            {' · '}{s.payer_is_me ? t('savings.splits.youPaid', 'you paid') : t('savings.splits.theyPaid', '{{name}} paid', { name: s.partner_name })}
            {s.payer_is_me && partnerLabel ? ` · ${partnerLabel}` : ''}
          </p>
          {change && (
            <p className="mt-0.5 text-xs text-amber-800 dark:text-amber-200">
              {change.kind === 'cancel'
                ? t('savings.splits.cancelRequest.sent', 'You asked {{name}} to cancel this split', { name: s.partner_name })
                : t('savings.splits.amend.sent', 'Change sent: {{total}} · you {{mine}} / {{name}} {{theirs}}', {
                  total: money(change.total_amount, s.currency), mine: money(change.my_share, s.currency),
                  theirs: money(change.partner_share, s.currency), name: s.partner_name,
                })}
            </p>
          )}
        </div>
        <div className="shrink-0 max-w-[55%] text-right">
          <p className="text-sm font-semibold text-gray-900 dark:text-white tabular-nums">{money(s.total_amount, s.currency)}</p>
          {left !== undefined ? (
            <p className={cn('mt-0.5 text-xs font-medium tabular-nums',
              left === 0 ? 'text-gray-600 dark:text-gray-400' : 'text-amber-800 dark:text-amber-200')}>
              {left === 0
                ? t('savings.splits.paidBack.done', 'Paid back')
                : left < share
                  ? t('savings.splits.paidBack.part', 'Part paid · {{amount}} left', { amount: money(left, s.currency) })
                  : s.payer_is_me
                    ? t('savings.splits.paidBack.owesYou', 'Owes you {{amount}}', { amount: money(left, s.currency) })
                    : t('savings.splits.paidBack.youOwe', 'You owe {{amount}}', { amount: money(left, s.currency) })}
            </p>
          ) : (
            <span className={cn('mt-0.5 inline-block text-xs font-medium px-1.5 py-0.5 rounded-full', STATUS_STYLE[s.status])}>
              {t(`savings.splits.status.${s.status}`, s.status)}
            </span>
          )}
        </div>
        <ChevronDownIcon aria-hidden="true"
          className={cn('lg:hidden mt-0.5 w-4 h-4 shrink-0 text-gray-500 dark:text-gray-400 transition-transform', open && 'rotate-180')} />
        {/* The whole summary is the tap target below lg. */}
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls={detailId}
          aria-label={t('savings.splits.details', 'Details: {{name}}', { name: s.description })}
          className="lg:hidden absolute -inset-x-2 -inset-y-1.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500" />
      </div>
      <div id={detailId} className={cn(open ? 'flex' : 'hidden', 'mt-2 flex-wrap items-center gap-x-1 lg:mt-0 lg:flex lg:w-[24rem] lg:flex-nowrap lg:justify-end')}>
        <p className="mr-auto lg:mr-2 text-xs text-gray-600 dark:text-gray-400 tabular-nums">
          {t('savings.splits.shares', 'you {{mine}} / {{name}} {{theirs}}', {
            mine: money(s.my_share, s.currency), theirs: money(s.partner_share, s.currency), name: s.partner_name,
          })}
        </p>
        {!readOnly && change && action(change.kind === 'cancel'
          ? t('savings.splits.cancelRequest.withdraw', 'Withdraw request')
          : t('savings.splits.amend.withdraw', 'Withdraw change'), onWithdrawChange, QUIET)}
        {!readOnly && ((s.status === 'active' && !s.pending_amendment) || (s.status === 'proposed' && s.created_by_me))
          && action(t('savings.splits.amend.button', 'Change'), onChange, QUIET)}
        {!readOnly && s.status === 'proposed' && s.created_by_me
          && action(t('savings.splits.withdraw', 'Withdraw'), onWithdraw, QUIET)}
        {!readOnly && s.status === 'active' && !s.payer_is_me && !s.pending_amendment
          && action(t('savings.splits.cancelRequest.button', 'Ask to cancel'), onAskCancel, DANGER)}
        {!readOnly && s.status === 'active' && s.payer_is_me
          && action(t('savings.splits.cancel', 'Cancel split'), onCancel, DANGER)}
      </div>
    </li>
  );
}
