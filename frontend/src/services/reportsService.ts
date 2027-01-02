/**
 * Reports Service
 * The spending, monthly-trend and goals reads behind /review.
 */

import { apiClient } from '@/lib/api-client';
import { ApiResponse } from '@/shared/types';
import { log } from '@/utils/logger';

interface ReportFilters {
    dateFrom?: string; // ISO date string
    dateTo?: string;
}

/** One month of totals, as `/reports/monthly-trends` and `SpendingReport` both carry it. */
export interface MonthlyTrend {
    month: string; // YYYY-MM
    income: number;
    expenses: number;
    net: number;
    amount: number;
    /** The month on the user's own money; see `SpendingReport.ownIncome`. */
    ownIncome?: number;
    livingExpenses?: number;
    /** The part of livingExpenses that came off loans: cash out, but saved. */
    loanPrincipal?: number;
    /** The part of livingExpenses paid on loans beyond their monthly payment: no usual cost. */
    loanPrepaid?: number;
    /** The part of livingExpenses paid from goal money, saved in earlier months. */
    goalSpent?: number;
}

export interface SpendingReport {
    totalExpenses: number;
    totalIncome: number;
    netSavings: number;  // Changed from netIncome to match backend
    savingsRate: number;
    categoryBreakdown: {
        category: string;
        amount: number;
        percentage: number;
        transactionCount: number;
        color?: string;
    }[];
    /** Income by category, in the same shape as `categoryBreakdown`. */
    incomeBreakdown?: {
        category: string;
        amount: number;
        percentage: number;
        transactionCount: number;
        color?: string;
    }[];
    monthlyTrends: MonthlyTrend[];
    /**
     * The totals above count every row but wallet transfers. These are the user's own money only:
     * income without transfers in, sale proceeds, loans or pass-through, and
     * spending without transfers out, holding purchases or pass-through.
     */
    ownIncome?: number;
    livingExpenses?: number;
    /** The part of livingExpenses that came off loans: cash out, but saved. */
    loanPrincipal?: number;
    /** The part of livingExpenses paid on loans beyond their monthly payment: no usual cost. */
    loanPrepaid?: number;
    /** The part of livingExpenses paid from goal money, saved in earlier months. */
    goalSpent?: number;
    /** Transfer rows the totals leave out. */
    transferCount?: number;
    topMerchants: {  // Changed from topExpenseCategories to match backend
        name: string;
        amount: number;
    }[];
    averageDailySpending: number;  // Changed from averageDailyExpense to match backend
    insights: {
        type: string;
        title: string;
        description: string;
        impact?: string;
    }[];
    comparisonPeriod?: {
        income: number;
        expenses: number;
        netSavings: number;
    };
}

/** A calendar year by month, in TWD (backend `YearReport`). Lists run from January to the last month begun. */
export interface YearReport {
    year: number;
    /** Months begun, and months over: they differ while the year runs. */
    elapsed: number;
    finished: number;
    /** The first month recorded whole (13 when none is); the ones before are not zeros. */
    firstMonth: number;
    /** The year the ledger starts in. */
    firstYear: number;
    /** Living costs per group ("group:food"); of a loan payment only the interest. */
    spending: Record<string, number[]>;
    /** Own income per category. */
    income: Record<string, number[]>;
    /** Paid for holdings; what sales brought back is not taken off. */
    invested: number[];
    /** Single expenses big enough to bend the year, without rent and loans. */
    large: { date: string; description: string; category: string; amount: number }[];
    /** 1 January's part of income and spending: the year's balances open at that day's close. */
    openingIncome: Record<string, number>;
    openingSpending: number;
    /** What payments took off loans. */
    principal: number[];
    /** Loan payments whole: linked to a loan, or filed as one. */
    loanPayments: number[];
    /** Rows recorded, and days with at least one. */
    entries: number;
    days: number;
}

export interface GoalsReport {
    totalGoals: number;
    activeGoals: number;
    completedGoals: number;
    totalTargetAmount: number;
    totalCurrentAmount: number;
    overallProgress: number;
    goalsOnTrack: number;
    goalsBehind: number;
    goalProgress: {
        id: string;
        title: string;
        category: string;
        targetAmount: number;
        currentAmount: number;
        progressPercentage: number;
        status: string;
        targetDate?: string;
        daysRemaining?: number;
        onTrack: boolean;
        monthlyRequired: number;
    }[];
    categorySummary: {
        category: string;
        count: number;
        totalTarget: number;
        totalCurrent: number;
        averageProgress: number;
    }[];
    insights: {
        type: string;
        title: string;
        description: string;
        impact?: string;
    }[];
}

class ReportsService {
    /**
     * Get spending analysis report.
     *
     * Asked for without `monthlyTrends` and `comparisonPeriod` (they come back
     * empty): no screen reads them, and they cost the backend three queries.
     * A year of months is `getMonthlyTrends`; the month before is its own report.
     */
    async getSpendingReport(filters: ReportFilters): Promise<ApiResponse<SpendingReport>> {
        const params = new URLSearchParams();
        if (filters.dateFrom) params.append('date_from', filters.dateFrom);
        if (filters.dateTo) params.append('date_to', filters.dateTo);
        params.append('detailed', 'false');

        const response = await apiClient.get<SpendingReport>(`/reports/spending?${params.toString()}`);

        log.debug('Spending report fetched from backend', response, 'ReportsService');
        return response as ApiResponse<SpendingReport>;
    }

    /**
     * Month-by-month totals over a range.
     *
     * The same figures `/spending` embeds, without the category breakdown, top
     * merchants and previous-period comparison it computes beside them — worth
     * asking for on their own when a caller wants a year of months and nothing
     * else, as the month review does.
     */
    async getMonthlyTrends(filters: ReportFilters): Promise<ApiResponse<MonthlyTrend[]>> {
        const params = new URLSearchParams();
        if (filters.dateFrom) params.append('date_from', filters.dateFrom);
        if (filters.dateTo) params.append('date_to', filters.dateTo);

        const response = await apiClient.get<MonthlyTrend[]>(`/reports/monthly-trends?${params.toString()}`);

        log.debug('Monthly trends fetched from backend', response, 'ReportsService');
        return response as ApiResponse<MonthlyTrend[]>;
    }

    async getYearReport(year: number): Promise<ApiResponse<YearReport>> {
        return apiClient.get<YearReport>(`/reports/year?year=${year}`) as Promise<ApiResponse<YearReport>>;
    }

    /**
     * Get goals progress report
     */
    async getGoalsReport(filters: ReportFilters): Promise<ApiResponse<GoalsReport>> {
        const params = new URLSearchParams();
        if (filters.dateFrom) params.append('date_from', filters.dateFrom);
        if (filters.dateTo) params.append('date_to', filters.dateTo);

        const response = await apiClient.get<GoalsReport>(`/reports/goals?${params.toString()}`);

        log.debug('Goals report fetched from backend', response, 'ReportsService');
        return response as ApiResponse<GoalsReport>;
    }
}

export const reportsService = new ReportsService();
