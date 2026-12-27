/**
 * A notification in the reader's language.
 *
 * The backend words every notice in English and sends what it is about beside it;
 * the ones it writes on its own are worded here from that. Anything else, or a
 * notice missing what its sentence needs, is shown as it came.
 */
import type { TFunction } from 'i18next';
import { formatCashAmount } from '@/utils/formatters';

export interface Notice {
  title: string;
  message: string;
  related_entity_type?: string | null;
  data?: Record<string, unknown> | null;
}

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

  switch (n.related_entity_type) {
    case 'deposit':
      if (d.matures_on) return say('deposit', { name: named, amount: money(), date: text('matures_on') });
      break;
    case 'loan':
      if (d.due_date) return say('loan', { name: named, amount: money(), date: text('due_date') });
      break;
    case 'spending_alert':
      if (d.spent && d.avg) {
        return say('spending', {
          spent: formatCashAmount(Number(d.spent), 'TWD'), average: formatCashAmount(Number(d.avg), 'TWD'), percent: text('pct_over'),
        });
      }
      break;
    case 'achievement':
      if (quoted) return say('achievement', { name: quoted, points: text('points') });
      break;
    case 'goal':
      if (quoted && n.title.includes('Goal reached')) return say('goal', { name: quoted });
      break;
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
