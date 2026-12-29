'use client';

import { useTranslation } from 'react-i18next';
import { CartesianGrid, Line, LineChart, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useIsDark } from '@/contexts/ThemeContext';
import { chartChrome, SERIES } from '@/lib/charts/palette';
import { formatTWDCompact } from '@/utils/formatters';

/** This month's spending day by day, against a usual month's and what the plan allows. */
export default function SpendingPace({ daily, usual, planned, money, visible }: {
  daily: number[]; usual: number[]; planned: number; money: (v: number) => string; visible: boolean;
}) {
  const { t } = useTranslation('common');
  const isDark = useIsDark();
  const chrome = chartChrome(isDark);
  const names = { now: t('budget.pace.now'), usual: t('budget.pace.usual'), planned: t('budget.pace.planned') };
  const data = usual.map((value, i) => ({ day: i + 1, usual: value, now: daily[i], planned }));
  const usualColor = isDark ? SERIES.gray : SERIES.slate;
  const tick = { fill: chrome.tick, fontSize: 11 };
  return (
    <div aria-hidden="true">
      <div className="flex gap-4 text-xs text-gray-600 dark:text-gray-400">
        <span className="flex items-center gap-1.5"><span className="w-5 border-t-[3px]" style={{ borderColor: SERIES.sky }} />{names.now}</span>
        <span className="flex items-center gap-1.5"><span className="w-5 border-t-2 border-dashed" style={{ borderColor: usualColor }} />{names.usual}</span>
        <span className="flex items-center gap-1.5"><span className="w-5 border-t border-dashed" style={{ borderColor: SERIES.amber }} />{names.planned}</span>
      </div>
      <div className="h-60">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 16, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke={chrome.grid} strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="day" tick={tick} tickLine={false} axisLine={false} minTickGap={24} />
            <YAxis tick={tick} tickLine={false} axisLine={false} width={72} tickFormatter={(v: number) => (visible ? formatTWDCompact(v) : '••')} />
            <Tooltip formatter={(v: number, key: string) => [money(v), names[key as keyof typeof names]]}
              labelFormatter={(day: number) => t('budget.pace.day', { day })}
              contentStyle={{ background: chrome.surface, border: `1px solid ${chrome.border}`, borderRadius: 8, fontSize: 12 }} />
            {/* A series, not a reference line: the axis then always reaches it. */}
            <Line dataKey="planned" stroke={SERIES.amber} strokeDasharray="8 4" dot={false} activeDot={false} isAnimationActive={false} />
            <Line dataKey="usual" type="stepAfter" stroke={usualColor} strokeWidth={2} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
            <Line dataKey="now" type="stepAfter" stroke={SERIES.sky} strokeWidth={3} dot={false} isAnimationActive={false} />
            {/* Today: on the 1st there is no line yet, only this. */}
            <ReferenceDot x={daily.length} y={daily[daily.length - 1]} r={5} fill={SERIES.sky} stroke={chrome.surface} strokeWidth={2} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
