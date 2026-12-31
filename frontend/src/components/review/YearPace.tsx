'use client';

import { useTranslation } from 'react-i18next';
import { CartesianGrid, Line, LineChart, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useIsDark } from '@/contexts/ThemeContext';
import { chartChrome, SERIES } from '@/lib/charts/palette';
import { formatTWDCompact } from '@/utils/formatters';

/** The year added up month by month, against last year or an even pace. SpendingPace, a month at a time. */
export default function YearPace({ now, pace, months, names, money, visible }: {
    now: number[]; pace: number[] | null; months: string[]; names: { now: string; pace: string };
    money: (v: number) => string; visible: boolean;
}) {
    const { t } = useTranslation('common');
    const isDark = useIsDark();
    const chrome = chartChrome(isDark);
    const paceColor = isDark ? SERIES.gray : SERIES.slate;
    const tick = { fill: chrome.tick, fontSize: 11 };
    const data = months.map((month, i) => ({ month, now: now[i], pace: pace?.[i] }));
    return (
        <div aria-hidden="true">
            <div className="flex gap-4 text-xs text-gray-600 dark:text-gray-400">
                <span className="flex items-center gap-1.5"><span className="w-5 border-t-[3px]" style={{ borderColor: SERIES.sky }} />{names.now}</span>
                {pace && <span className="flex items-center gap-1.5"><span className="w-5 border-t-2 border-dashed" style={{ borderColor: paceColor }} />{names.pace}</span>}
            </div>
            <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data} margin={{ top: 16, right: 12, left: 0, bottom: 0 }}>
                        <CartesianGrid stroke={chrome.grid} strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="month" tick={tick} tickLine={false} axisLine={false} minTickGap={12} />
                        <YAxis tick={tick} tickLine={false} axisLine={false} width={76} tickFormatter={(v: number) => (visible ? formatTWDCompact(v) : '••')} />
                        <Tooltip formatter={(v: number, key: string) => [money(v), names[key as keyof typeof names]]}
                            labelFormatter={(month: string) => t('review.year.through', { month })}
                            contentStyle={{ background: chrome.surface, border: `1px solid ${chrome.border}`, borderRadius: 8, fontSize: 12 }} />
                        <Line dataKey="pace" stroke={paceColor} strokeWidth={2} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
                        <Line dataKey="now" stroke={SERIES.sky} strokeWidth={3} dot={false} isAnimationActive={false} />
                        {/* Where the year stands: in January there is no line yet, only this. */}
                        <ReferenceDot x={months[now.length - 1]} y={now[now.length - 1]} r={5} fill={SERIES.sky} stroke={chrome.surface} strokeWidth={2} />
                    </LineChart>
                </ResponsiveContainer>
            </div>
        </div>
    );
}
