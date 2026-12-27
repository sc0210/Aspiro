/**
 * A notification in the reader's language.
 *
 * The backend words every notice in English and sends what it is about beside it.
 * Known ones are worded again here, from that or from the names and amounts in the
 * English sentence. Anything else is shown as it came.
 */
import type { TFunction } from 'i18next';
import { daysTo } from '@/lib/deposits/days';
import { businessToday } from '@/lib/portfolio/businessDate';
import { formatCashAmount } from '@/utils/formatters';

export interface Notice {
  title: string;
  message: string;
  created_at?: string;
  related_entity_type?: string | null;
  data?: Record<string, unknown> | null;
}

/** What the backend calls a deposit the user did not name (transactions/services.py). */
const UNNAMED_DEPOSIT = 'Transfer to Emergency Wallet';

export function depositName(description: string, t: TFunction): string {
  return description === UNNAMED_DEPOSIT ? t('common:notifications.unnamedDeposit') : description;
}

/** Sentences between partners (backend peers/service.py and splits.py), by the words that tell them apart. */
const PEER: [key: string, sentence: RegExp, parts: string[]][] = [
  ['splitAdded', /^(.+?) split "(.+)" with you;/, ['name', 'bill']],
  ['splitProposed', /^(.+?) wants to split "(.+)" with you/, ['name', 'bill']],
  ['splitAccepted', /^(.+?) accepted "(.+)"\.$/, ['name', 'bill']],
  ['splitDeclined', /^(.+?) declined "(.+)"\.$/, ['name', 'bill']],
  ['splitWithdrawn', /^(.+?) withdrew "(.+)"\.$/, ['name', 'bill']],
  ['splitCancelled', /^(.+?) cancelled "(.+)"; your share was removed/, ['name', 'bill']],
  ['splitClosed', /^(.+?) closed "(.+)"; nothing is owed/, ['name', 'bill']],
  ['splitUpdated', /^(.+?) updated "(.+)"\.$/, ['name', 'bill']],
  ['cancelAsked', /^(.+?) asks to cancel "(.+)"\.$/, ['name', 'bill']],
  ['changeAsked', /^(.+?) wants to change "(.+)"\.$/, ['name', 'bill']],
  ['changeAccepted', /^(.+?) accepted your change to "(.+)"\.$/, ['name', 'bill']],
  ['changeDeclined', /^(.+?) declined your change to "(.+)"\.$/, ['name', 'bill']],
  ['cancelAccepted', /^(.+?) accepted your request to cancel "(.+)"\.$/, ['name', 'bill']],
  ['cancelDeclined', /^(.+?) declined your request to cancel "(.+)"\.$/, ['name', 'bill']],
  ['splitLeftGoal', /^"(.+)" is no longer paid from its goal/, ['bill']],
  ['repaidRecorded', /^(.+?) recorded that you paid back (.+)\.$/, ['name', 'amount']],
  ['repaidClaimed', /^(.+?) says they paid you back (.+?)\. Confirm/, ['name', 'amount']],
  ['repaidConfirmed', /^(.+?) confirmed your repayment of (.+)\.$/, ['name', 'amount']],
  ['repaidRefused', /^(.+?) did not confirm your repayment of (.+)\.$/, ['name', 'amount']],
  ['repaidUndone', /^(.+?) (?:undid|withdrew) the repayment of (.+)\.$/, ['name', 'amount']],
  ['settleReminder', /^You owe (.+) ([A-Z]{3} [\d,.]+(?: \+ [A-Z]{3} [\d,.]+)*) for shared bills/, ['name', 'amount']],
  ['settleReminded', /^You reminded (.+) to settle up (.+)\.$/, ['name', 'amount']],
  ['invite', /^(.+?) wants to connect with you as a peer/, ['name']],
  ['inviteAccepted', /^(.+?) accepted your peer invite/, ['name']],
  ['inviteDeclined', /^(.+?) declined your peer invite/, ['name']],
  ['goalDeposit', /^(.+?) set aside (\S+) toward "(.+)"\.$/, ['name', 'amount', 'bill']],
  ['goalTogether', /^"(.+)" reached its target together/, ['bill']],
];

export function notificationText(n: Notice, t: TFunction): { title: string; message: string } {
  const d = n.data ?? {};
  const text = (key: string) => (d[key] == null ? '' : String(d[key]));
  const money = () => formatCashAmount(Number(d.amount) || 0, text('currency') || 'TWD');
  // Notices sent before the name was in `data` have it only in their sentence.
  const quoted = /“(.+)”/.exec(n.message)?.[1];
  const named = text('name') || n.message.split(': ')[0];
  const say = (key: string, values: Record<string, unknown>) => ({
    title: t(`common:notifications.${key}.title`, values), message: t(`common:notifications.${key}.message`, values),
  });
  // Days left when it was sent, as the backend's own title has it.
  const when = (key: string, days: number, values: Record<string, unknown>) =>
    say(days > 0 ? key : `${key}${days === 0 ? 'Today' : 'Past'}`, { ...values, days });

  switch (n.related_entity_type) {
    case 'deposit':
      if (!d.matures_on) break;
      return when('deposit', daysTo(text('matures_on'), businessToday(n.created_at ? new Date(n.created_at) : new Date())),
        { name: depositName(named, t), amount: money(), date: text('matures_on') });
    case 'loan':
      if (!d.due_date) break;
      return when('loan', Math.max(0, Number(d.days_until) || 0), { name: named, amount: money(), date: text('due_date') });
    case 'spending_alert':
      if (!d.spent || !d.avg) break;
      return say('spending', {
        spent: formatCashAmount(Number(d.spent), 'TWD'), average: formatCashAmount(Number(d.avg), 'TWD'), percent: text('pct_over'),
      });
    case 'achievement':
      if (!quoted) break;
      return say('achievement', {
        name: t(`goals:achievements.catalogue.${text('achievement_type').toLowerCase()}.title`, { defaultValue: quoted }), points: text('points'),
      });
    case 'goal':
      if (!quoted || !n.title.includes('Goal reached')) break;
      return say('goal', { name: quoted });
  }
  if (d.action) {
    for (const [key, sentence, parts] of PEER) {
      const found = sentence.exec(n.message);
      if (found) return say(key, Object.fromEntries(parts.map((part, i) => [part, found[i + 1]])));
    }
  }
  return { title: n.title, message: n.message };
}

/** "3 hours ago" in the reader's language; the date once it is over a week old. */
export function relativeTime(date: Date | string, language: string, now: number = Date.now()): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  const minutes = Math.floor((now - d.getTime()) / 60_000);
  const ago = new Intl.RelativeTimeFormat(language, { numeric: 'auto' });
  if (minutes < 1) return ago.format(0, 'second');
  if (minutes < 60) return ago.format(-minutes, 'minute');
  if (minutes < 1440) return ago.format(-Math.floor(minutes / 60), 'hour');
  if (minutes < 10_080) return ago.format(-Math.floor(minutes / 1440), 'day');
  return d.toLocaleDateString(language, { month: 'short', day: 'numeric' });
}
