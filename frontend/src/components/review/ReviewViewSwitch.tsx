'use client';

import { useTranslation } from 'react-i18next';
import { cn } from '@/utils/cn';

export type ReviewView = 'month' | 'year';

export function ReviewViewSwitch({ view, onChange }: { view: ReviewView; onChange: (view: ReviewView) => void }) {
    const { t } = useTranslation('common');
    return (
        <div role="group" aria-label={t('review.viewSwitch')} className="mx-auto grid grid-cols-2 gap-1 rounded-full bg-gray-100 p-1 dark:bg-gray-800 sm:max-w-xs">
            {(['month', 'year'] as const).map((value) => (
                <button key={value} type="button" aria-pressed={view === value} onClick={() => onChange(value)}
                    className={cn(
                        'min-h-[44px] rounded-full text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400',
                        view === value ? 'bg-white text-gray-900 shadow-sm dark:bg-gray-700 dark:text-white' : 'text-gray-600 dark:text-gray-300',
                    )}>
                    {t(`review.view.${value}`)}
                </button>
            ))}
        </div>
    );
}
