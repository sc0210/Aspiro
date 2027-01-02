"""
Unit tests for DashboardService.
Pure methods are tested directly; methods with DB access are tested with mocked repos.
"""

import pytest
from decimal import Decimal
from unittest.mock import AsyncMock, MagicMock, patch

from app.modules.dashboard.services import DashboardService
from app.modules.dashboard.schemas import PeriodEnum
from app.utils.datetime_helpers import business_today


# ─── Helpers ────────────────────────────────────────────────────────────────

def make_service(db=None):
    """Create a DashboardService with all dependencies mocked."""
    mock_db = db or MagicMock()
    with (
        patch("app.modules.dashboard.services.TransactionRepository"),
        patch("app.modules.dashboard.services.TransactionCategoryRepository"),
        patch("app.modules.dashboard.services.PortfolioRepository"),
        patch("app.modules.dashboard.services.UserRepository"),
    ):
        svc = DashboardService(mock_db)

    # Replace the auto-created mocks with fresh AsyncMock instances
    svc.transaction_repo = MagicMock()
    svc.category_repo = MagicMock()
    svc.portfolio_repo = MagicMock()
    svc.user_repo = MagicMock()
    return svc


# ─── DashboardService._get_relative_time ─────────────────────────────────────


# ─── DashboardService._get_date_range ────────────────────────────────────────

class TestGetDateRange:

    def setup_method(self):
        self.svc = make_service()

    def test_seven_days_range(self):
        date_from, date_to = self.svc._get_date_range(PeriodEnum.SEVEN_DAYS)
        today = business_today()
        assert date_to == today
        assert (today - date_from).days >= 6

    def test_thirty_days_range(self):
        date_from, date_to = self.svc._get_date_range(PeriodEnum.THIRTY_DAYS)
        today = business_today()
        assert date_to == today
        assert (today - date_from).days >= 29

    def test_month_range_starts_on_first(self):
        date_from, date_to = self.svc._get_date_range(PeriodEnum.MONTH)
        today = business_today()
        assert date_from.day == 1
        assert date_from.month == today.month
        assert date_from.year == today.year

    def test_ninety_days_range(self):
        date_from, date_to = self.svc._get_date_range(PeriodEnum.NINETY_DAYS)
        today = business_today()
        assert date_to == today
        assert (today - date_from).days >= 89


# ─── DashboardService._get_goals_summary ─────────────────────────────────────

class TestGetGoalsSummary:

    @pytest.mark.asyncio
    async def test_returns_goals_stub(self):
        svc = make_service()
        result = await svc._get_goals_summary("user-id")
        # Goals module removed; returns stub with zero values
        assert result["active_goals"] == 0
        assert result["completed_goals"] == 0
        assert result["total_target"] == Decimal("0")
        assert result["total_current"] == Decimal("0")


class TestEmergencyFundMonths:
    """Cover is the cash no goal holds over the usual month, whatever period is selected."""

    @pytest.mark.unit
    @pytest.mark.asyncio
    @pytest.mark.parametrize("usual, months", [(Decimal("100000"), 5.6), (None, None), (Decimal("0"), None)])
    async def test_free_cash_over_the_usual_month(self, usual, months):
        svc = make_service()
        svc.transaction_repo.usual_living_costs = AsyncMock(return_value=usual)
        with patch("app.modules.goals.reservations.reachable_cash", AsyncMock(return_value=Decimal("560000"))):
            assert await svc._emergency_fund_months("user-id") == months


# ─── DashboardService.get_dashboard_stats: savings rate ─────────────────────

class TestSavingsRateIsOnOwnMoney:
    """The rate /review shows: own income less living costs, over own income."""

    @pytest.mark.asyncio
    async def test_a_stock_purchase_and_a_transfer_in_do_not_move_the_rate(self):
        svc = make_service()
        db_result = MagicMock()
        db_result.scalars.return_value.all.return_value = []
        svc.db.execute = AsyncMock(return_value=db_result)
        # 100k salary + 50k moved in from Emergency; 30k living + 200k of shares.
        svc.transaction_repo.get_summary = AsyncMock(return_value={
            "total_income": Decimal("150000"), "total_expenses": Decimal("230000"),
            "own_income": Decimal("100000"), "living_expenses": Decimal("45000"),
            "loan_principal": Decimal("15000"),
        })
        svc.transaction_repo.usual_living_costs = AsyncMock(return_value=None)
        svc._get_goals_summary = AsyncMock(return_value={})
        svc._get_portfolio_summary = AsyncMock(return_value={})
        svc._calculate_all_wallets = AsyncMock(return_value=(Decimal("0"),) * 3)
        svc._get_total_debt = AsyncMock(return_value=Decimal("0"))

        stats = await svc.get_dashboard_stats("00000000-0000-0000-0000-000000000001", PeriodEnum.MONTH)

        assert stats.savings_rate == 70.0  # every row would say -53.3%
        assert stats.own_income == Decimal("100000") and stats.living_expenses == Decimal("45000")
        assert stats.total_income == Decimal("150000")  # cash flow still counts everything
