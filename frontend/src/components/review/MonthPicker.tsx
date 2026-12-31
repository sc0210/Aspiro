'use client';

import { useTranslation } from 'react-i18next';
import { cn } from '@/utils/cn';
import { monthLabel, shiftMonth, type MonthRange } from '@/lib/review';
import { PeriodStepper } from './PeriodStepper';

interface MonthPickerProps {
    range: MonthRange;
    onChange: (monthKey: string) => void;
}

/**
 * Which month is under review, and the two steps either side of it.
 *
 * Forward is barred at the current month rather than merely discouraged: a
 * future month has no transactions, and a page that will happily render an
 * empty October in September teaches the reader that empty means "nothing
 * recorded" when it means "has not happened".
 */
export function MonthPicker({ range, onChange }: MonthPickerProps) {
    const { t, i18n } = useTranslation('common');

    const previous = shiftMonth(range.key, -1);
    const next = shiftMonth(range.key, 1);
    // range.today, not new Date(): the range already carries the day it was measured
    // against, and reading a second clock here let this disagree with the month it was
    // showing — "next month" stayed enabled into a month that had since begun.
    const thisMonth = range.today.slice(0, 7);
    const atLatest = next > thisMonth;

    return (
        <PeriodStepper
            label={monthLabel(range.key, i18n.language)}
            previous={{ label: t('review.previousMonth', 'Previous month'), onClick: () => onChange(previous) }}
            next={{ label: t('review.nextMonth', 'Next month'), onClick: () => onChange(next), disabled: atLatest }}
        >
            {range.partial ? (
                <p className="text-xs text-gray-500 dark:text-gray-400">
                    {t('review.soFar', 'Day {{days}} — the month is still running', { days: range.days })}
                </p>
            ) : (
                range.key !== thisMonth && (
                    <button
                        type="button"
                        onClick={() => onChange(thisMonth)}
                        className={cn(
                            'text-xs text-primary-700 dark:text-primary-400 hover:underline',
                            'focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 rounded',
                        )}
                    >
                        {t('review.backToThisMonth', 'Back to this month')}
                    </button>
                )
            )}
        </PeriodStepper>
    );
}
