'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import Link from 'next/link';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { PageHeader } from '@/components/layout/PageHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { EmptyState } from '@/components/ui/EmptyState';
import { useAppMode } from '@/hooks/useAppMode';
import { useMonthReview } from '@/hooks/useMonthReview';
import { useReviewTopTransactions } from '@/hooks/useReviewTopTransactions';
import { defaultReviewMonth } from '@/lib/review';
import { MonthContextCard } from '@/components/review/MonthContextCard';
import { MonthPicker } from '@/components/review/MonthPicker';
import { ReviewHero } from '@/components/review/ReviewHero';
import { IncomeBreakdown, SpendingBreakdown } from '@/components/review/SpendingBreakdown';
import { WealthMoveCard } from '@/components/review/WealthMoveCard';
import { GoalsTodayCard } from '@/components/review/GoalsTodayCard';
import { MobileReview } from '@/components/review/MobileReview';
import { NextMonthCard } from '@/components/review/NextMonthCard';
import { TopTransactionsCard } from '@/components/review/TopTransactionsCard';
import { ReviewViewSwitch, type ReviewView } from '@/components/review/ReviewViewSwitch';
import { YearReview } from '@/components/review/YearReview';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { ArrowDownTrayIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { TOP_BAR_BUTTON } from '@/components/layout/topBarStyles';
import { transactionService } from '@/services/transactionService';

/**
 * One month, read as a story rather than a data set.
 *
 * It answers "how did last month go": a fixed window, a verdict, and the
 * handful of figures that change what you would do next month. It replaced
 * /reports (retired 2026-09-17), which read the same endpoints for a range you
 * picked; the difference was entirely in what gets left out.
 */
function DesktopReviewPage({ viewSwitch, monthKey, setMonthKey }: { viewSwitch: ReactNode; monthKey: string; setMonthKey: (monthKey: string) => void }) {
    const { t } = useTranslation('common');
    const { isAuthenticated, isDemo, isLoading: authLoading } = useAppMode();
    const router = useRouter();

    const {
        review,
        context,
        portfolio,
        life,
        emergency,
        netWorth,
        goals,
        isLoading,
        isError,
        balancesLoading,
        balancesOutOfRange,
        balancesError,
        goalsLoading,
        goalsError,
        contextLoading,
        contextError,
    } = useMonthReview(monthKey);
    // For TopTransactionsCard, which mounts after the month has loaded: ask now, not then.
    useReviewTopTransactions(review.range);

    useEffect(() => {
        if (!authLoading && !isAuthenticated && !isDemo) {
            router.replace('/auth/signin');
        }
    }, [authLoading, isAuthenticated, isDemo, router]);

    const showSpinner = authLoading || ((isAuthenticated || isDemo) && isLoading);

    // The month on screen as a CSV — the same backend export /transactions uses.
    // Not in demo mode: there is no backend behind it.
    const [exporting, setExporting] = useState(false);
    const exportMonth = async () => {
        setExporting(true);
        try {
            await transactionService.downloadCSV(review.range.from, review.range.to);
        } catch {
            toast.error(t('review.exportFailed', "The month couldn't be exported. Try again."));
        } finally {
            setExporting(false);
        }
    };
    const topBarActions = isAuthenticated && !isDemo ? (
        // Nothing recorded, or a month not yet begun: no header-only download.
        <button type="button" onClick={exportMonth} disabled={exporting || review.isEmpty || review.range.days === 0} className={TOP_BAR_BUTTON}>
            <ArrowDownTrayIcon className="w-4 h-4" />
            {t('review.exportMonth', 'Export month (CSV)')}
        </button>
    ) : undefined;

    return (
        <DashboardLayout topBarActions={topBarActions}>
            <div className="max-w-6xl mx-auto space-y-5 pb-8">
                <PageHeader
                    title={t('review.pageTitle', 'Review')}
                    subtitle={t('review.pageSubtitle', 'How the month went, and what changed since the one before.')}
                    accent="primary"
                />

                {viewSwitch}
                <div data-tour="rev-month"><MonthPicker range={review.range} onChange={setMonthKey} /></div>

                {showSpinner ? (
                    <div className="flex items-center justify-center py-24">
                        <LoadingSpinner />
                    </div>
                ) : isError ? (
                    <EmptyState
                        icon="⚠️"
                        title={t('review.errorTitle', "This month wouldn't load")}
                        description={t(
                            'review.errorBody',
                            'The figures for this month could not be fetched. Try again, or pick another month.',
                        )}
                    />
                ) : review.isEmpty ? (
                    <EmptyState
                        icon="📭"
                        title={t('review.emptyTitle', 'Nothing recorded this month')}
                        description={t(
                            'review.emptyBody',
                            'No income or spending was logged in this month, so there is nothing to review yet.',
                        )}
                        action={
                            <Link
                                href="/transactions/add"
                                className="inline-flex items-center justify-center px-4 py-2 rounded-lg bg-primary-700 hover:bg-primary-800 text-white text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                            >
                                {t('review.addTransaction', 'Add a transaction')}
                            </Link>
                        }
                    />
                ) : (
                    <>
                        <div data-tour="rev-hero"><ReviewHero review={review} /></div>

                        <MonthContextCard
                            context={context}
                            loading={contextLoading}
                            error={contextError}
                        />

                        <NextMonthCard review={review} context={contextLoading || contextError ? undefined : context} />

                        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                            <div className="lg:col-span-2 space-y-5" data-tour="rev-breakdown">
                                <SpendingBreakdown review={review} />
                                {/* Where it came from, beneath where it went. */}
                                <IncomeBreakdown review={review} />
                            </div>
                            <div className="space-y-5">
                                <WealthMoveCard
                                    portfolio={portfolio}
                                    life={life}
                                    emergency={emergency}
                                    netWorth={netWorth}
                                    loading={balancesLoading}
                                    outOfRange={balancesOutOfRange}
                                    error={balancesError}
                                />
                                <TopTransactionsCard range={review.range} kind="expense" />
                                <TopTransactionsCard range={review.range} kind="income" />
                                <GoalsTodayCard
                                    goals={goals}
                                    loading={goalsLoading}
                                    error={goalsError}
                                />
                            </div>
                        </div>
                    </>
                )}
            </div>
        </DashboardLayout>
    );
}

/**
 * Breakpoint switch (#344): phones get MobileReview — the month's verdict and net,
 * then where the money went; tablet/desktop get the full page.
 */
export default function ReviewPage() {
    const isMobile = useIsMobile();
    const [view, setView] = useState<ReviewView>('month');
    // Resolved once, or the month could change under the reader.
    const [firstMonth] = useState(() => defaultReviewMonth());
    // Kept here to survive the switch to the year, which opens on the picked month's own.
    // Until one is picked the year has its own default: in January, the year just ended.
    const [picked, setPicked] = useState<string>();
    const openMonth = (monthKey: string) => {
        setPicked(monthKey);
        setView('month');
    };
    if (isMobile === null) {
        return (
            <DashboardLayout>
                <div className="flex items-center justify-center py-24"><LoadingSpinner /></div>
            </DashboardLayout>
        );
    }
    const viewSwitch = <ReviewViewSwitch view={view} onChange={setView} />;
    if (view === 'year') {
        return <YearReview viewSwitch={viewSwitch} isMobile={isMobile} onOpenMonth={openMonth}
            initialYear={picked ? Number(picked.slice(0, 4)) : undefined} />;
    }
    const month = { viewSwitch, monthKey: picked ?? firstMonth, setMonthKey: setPicked };
    return isMobile ? <MobileReview {...month} /> : <DesktopReviewPage {...month} />;
}
