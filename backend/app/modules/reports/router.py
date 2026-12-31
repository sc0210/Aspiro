"""
Reports API router: the read endpoints behind /review.

Spending (this month and last), monthly trends (the year around it) and goals.
The /reports page, and with it the portfolio, comprehensive and CSV-export
endpoints only it called, was retired on 2026-09-17.
"""

from datetime import date, datetime, timedelta
from typing import List, Optional
from fastapi import APIRouter, Depends, Query, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.common.schemas import ApiResponse
from app.core.database import get_db
from app.modules.users.dependencies import get_current_active_user
from app.modules.users.models import User
from app.core.logger import get_logger

from .schemas import (
    SpendingReport,
    MonthlyTrend,
    GoalsReport,
    YearReport,
)
from .services import ReportsService
from app.utils.datetime_helpers import business_today

logger = get_logger(__name__)

router = APIRouter()


def _parse_date_param(date_str: Optional[str], default: date, name: str) -> date:
    """A date query parameter (YYYY-MM-DD or ISO datetime), or `default` when absent.

    One that is present but unreadable is a 422, not the default: `date_to=2026-11-31`
    used to answer 200 with a window running to today, a report for dates nobody asked for.
    So is one that is present but empty (`?date_to=`): only `None` means absent.
    """
    if date_str is None:
        return default

    try:
        return datetime.fromisoformat(date_str.replace("Z", "+00:00")).date()
    except ValueError:
        raise HTTPException(
            status_code=422, detail=f"{name} is not a valid date (use YYYY-MM-DD)"
        ) from None


@router.get("/spending", response_model=SpendingReport)
async def get_spending_report(
    date_from: Optional[str] = Query(
        None,
        description="Start date for report (ISO format or YYYY-MM-DD)",
    ),
    date_to: Optional[str] = Query(
        None,
        description="End date for report (ISO format or YYYY-MM-DD)",
    ),
    detailed: bool = Query(
        True,
        description="Also compute monthly trends and the previous-period comparison, "
        "three more queries. The app reads neither and sends false.",
    ),
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Get spending analysis report for date range.

    Returns comprehensive spending breakdown including:
    - Total income and expenses
    - Net savings and savings rate
    - Category breakdown with percentages
    - Monthly spending trends and the previous period (only when detailed)
    - Top merchants
    - Insights and recommendations
    """
    logger.info(
        f"Generating spending report for user {current_user.id} "
        f"from {date_from} to {date_to}"
    )

    # Default to last 30 days if not specified
    default_to = business_today()
    default_from = default_to - timedelta(days=30)

    date_from_parsed = _parse_date_param(date_from, default_from, "date_from")
    date_to_parsed = _parse_date_param(date_to, default_to, "date_to")

    # Validate date range
    if date_from_parsed > date_to_parsed:
        raise HTTPException(
            status_code=400, detail="date_from must be before or equal to date_to"
        )

    service = ReportsService(db)
    report = await service.get_spending_report(
        str(current_user.id), date_from_parsed, date_to_parsed, detailed=detailed
    )

    return report


@router.get("/monthly-trends", response_model=List[MonthlyTrend])
async def get_monthly_trends(
    date_from: Optional[str] = Query(
        None, description="Start date (ISO format or YYYY-MM-DD)"
    ),
    date_to: Optional[str] = Query(
        None, description="End date (ISO format or YYYY-MM-DD)"
    ),
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Month-by-month income, expenses and net over a date range.

    The same figures `/spending` embeds as `monthlyTrends`, on their own. That
    endpoint eager-loads every transaction in the window and builds a category
    breakdown, top merchants and a previous-period comparison beside them —
    work worth doing for a month, and worth avoiding for the year the month
    review asks for purely to place one month among its neighbours.
    """
    default_to = business_today()
    default_from = default_to - timedelta(days=365)

    date_from_parsed = _parse_date_param(date_from, default_from, "date_from")
    date_to_parsed = _parse_date_param(date_to, default_to, "date_to")

    if date_from_parsed > date_to_parsed:
        raise HTTPException(
            status_code=400, detail="date_from must be before or equal to date_to"
        )

    service = ReportsService(db)
    return await service.get_monthly_trends(
        str(current_user.id), date_from_parsed, date_to_parsed
    )


@router.get("/year", response_model=ApiResponse[YearReport])
async def get_year_report(
    year: int = Query(..., ge=2000, le=2100),
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """A calendar year by month: living costs per group and own income per category, in TWD."""
    if year > business_today().year:
        raise HTTPException(status_code=422, detail="That year has not begun")
    return ApiResponse.success_response(data=await ReportsService(db).get_year(str(current_user.id), year))


@router.get("/goals", response_model=GoalsReport)
async def get_goals_report(
    date_from: Optional[str] = Query(
        None,
        description="Start date for report (ISO format or YYYY-MM-DD)",
    ),
    date_to: Optional[str] = Query(
        None,
        description="End date for report (ISO format or YYYY-MM-DD)",
    ),
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Get goals tracking report.

    Returns comprehensive goals analysis including:
    - Total, active, and completed goals
    - Overall progress percentage
    - Individual goal progress with on-track status
    - Category summary
    - Monthly contribution requirements
    - Insights and recommendations
    """
    logger.info(
        f"Generating goals report for user {current_user.id} "
        f"from {date_from} to {date_to}"
    )

    # Default to last 30 days if not specified
    default_to = business_today()
    default_from = default_to - timedelta(days=30)

    date_from_parsed = _parse_date_param(date_from, default_from, "date_from")
    date_to_parsed = _parse_date_param(date_to, default_to, "date_to")

    # Validate date range
    if date_from_parsed > date_to_parsed:
        raise HTTPException(
            status_code=400, detail="date_from must be before or equal to date_to"
        )

    service = ReportsService(db)
    report = await service.get_goals_report(
        str(current_user.id), date_from_parsed, date_to_parsed
    )

    return report
