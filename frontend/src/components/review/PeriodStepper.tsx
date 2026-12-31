'use client';

import type { ReactNode } from 'react';
import { ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline';
import { Card } from '@/components/ui/Card';

interface Step { label: string; onClick: () => void; disabled?: boolean }

const STEP =
    'p-2 rounded-lg min-w-[44px] min-h-[44px] flex items-center justify-center transition-colors ' +
    'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 hover:text-gray-900 dark:hover:text-white ' +
    'focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ' +
    'disabled:opacity-40 disabled:hover:bg-transparent disabled:cursor-not-allowed';

/** The month or year under review, a step either side of it, and a line about it. */
export function PeriodStepper({ label, previous, next, children }: { label: string; previous: Step; next: Step; children?: ReactNode }) {
    return (
        <Card padding="sm" className="flex items-center justify-between gap-3">
            <button type="button" onClick={previous.onClick} disabled={previous.disabled} aria-label={previous.label} className={STEP}>
                <ChevronLeftIcon className="w-5 h-5" />
            </button>
            <div className="min-w-0 text-center">
                <p className="text-base font-semibold text-gray-900 dark:text-white truncate">{label}</p>
                {children}
            </div>
            <button type="button" onClick={next.onClick} disabled={next.disabled} aria-label={next.label} className={STEP}>
                <ChevronRightIcon className="w-5 h-5" />
            </button>
        </Card>
    );
}
