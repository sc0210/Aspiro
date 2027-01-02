"""The goals report credits the retirement goal the Portfolio wallet, as /goals does.

/goals credits it the portfolio page's total, which leaves out Emergency-wallet
holdings. The report summed every active holding, so a bond or deposit held in
the Emergency wallet raised the retirement goal on /review, in the home page's
goals-behind count and in LINE /goals, but not on /goals.
"""

from datetime import date, datetime, timezone
from decimal import Decimal
from uuid import uuid4

import pytest

from app.modules.goals.models import Goal, GoalCategory, GoalStatus
from app.modules.portfolio.models import HoldingWalletType, Portfolio, PortfolioHolding
from app.modules.reports.services import ReportsService

pytestmark = [pytest.mark.asyncio, pytest.mark.database]


def _holding(portfolio, user_id, symbol, kind, wallet, value, active=True):
    value = Decimal(value)
    return PortfolioHolding(
        id=uuid4(), portfolio_id=portfolio.id, user_id=user_id, symbol=symbol, name=symbol, type=kind,
        exchange="TWSE", currency="TWD", market="TW", wallet_type=wallet,
        quantity=Decimal("1"), average_cost=value, current_price=value,
        total_cost=value, total_value=value, gain_loss=Decimal("0"), gain_loss_percentage=Decimal("0"),
        is_active=active, purchase_date=datetime(2026, 1, 5, tzinfo=timezone.utc),
    )


async def test_emergency_wallet_holdings_are_not_credited_to_retirement(async_session, test_user):
    user = test_user.id
    portfolio = Portfolio(id=uuid4(), user_id=user, name="P", currency="TWD", is_active=True, is_default=True)
    async_session.add(portfolio)
    await async_session.flush()
    async_session.add_all([
        _holding(portfolio, user, "0050", "etf", HoldingWalletType.PORTFOLIO, "600000"),
        _holding(portfolio, user, "BOND", "bond", HoldingWalletType.EMERGENCY, "400000"),
        _holding(portfolio, user, "2330", "stock", HoldingWalletType.PORTFOLIO, "900000", active=False),
        Goal(
            id=uuid4(), user_id=user, title="Retirement", category=GoalCategory.RETIREMENT,
            status=GoalStatus.ACTIVE, target_amount=Decimal("1000000"), current_amount=Decimal("0"),
        ),
    ])
    await async_session.commit()

    report = await ReportsService(async_session).get_goals_report(str(user), date(2026, 1, 1), date(2026, 12, 31))

    [row] = report.goal_progress
    assert row.current_amount == pytest.approx(600000)
    assert row.progress_percentage == pytest.approx(60)
