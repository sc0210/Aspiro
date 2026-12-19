"""The goals report reads each goal's progress the way its card on /goals does.

The report took every goal's stored current_amount. An emergency-fund goal
cannot reserve (its money lives in the Emergency Wallet), so it sat near 0%
on /review and, with a target date within six months, counted as a goal
behind on the home page's 待處理 card while /goals showed the wallet's share.
A goal with invested lots showed their cost there, not their market value.
"""

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

import pytest
from sqlalchemy import update

from app.modules.goals.schemas import GoalContributionCreate, GoalCreate
from app.modules.goals.service import GoalService
from app.modules.portfolio.models import PortfolioHolding
from app.modules.portfolio.schemas import HoldingCreate
from app.modules.portfolio.services import get_portfolio_service
from app.modules.reports.services import ReportsService
from app.modules.transactions.models import (
    Transaction,
    TransactionType,
    TransactionWalletType,
)

D = Decimal
pytestmark = [pytest.mark.asyncio, pytest.mark.database]


@pytest.fixture(autouse=True)
def _no_price_fetch(monkeypatch):
    import app.core.background_tasks as bg

    async def nothing(*args, **kwargs):
        return None

    monkeypatch.setattr(bg, "run_in_background", nothing)


def _income(user_id, category_id, amount, wallet):
    return Transaction(
        user_id=user_id, type=TransactionType.INCOME, wallet_type=wallet, amount=D(amount),
        currency="TWD", description="Salary", transaction_date=date(2026, 1, 1), category_id=category_id,
    )


async def _report(session, user):
    return await ReportsService(session).get_goals_report(
        str(user), date(2026, 1, 1), date(2026, 12, 31), portfolio_total_twd=0.0
    )


async def _card_value(goals, goal_id, user):
    goal = await goals.get_goal(goal_id, user)
    await goals.attach_money([goal], user)
    return goal.value_amount


async def test_an_emergency_fund_reads_its_wallet_not_a_saved_amount(async_session, test_user, test_category):
    user = test_user.id
    async_session.add(_income(user, test_category.id, "80000", TransactionWalletType.EMERGENCY))
    await async_session.commit()
    goals = GoalService(async_session)
    goal = (await goals.create_goal(user, GoalCreate(
        title="Six months", category="emergency_fund", target_amount=D("100000"),
        target_date=datetime.now(timezone.utc) + timedelta(days=60),
    ))).id

    report = await _report(async_session, user)

    [row] = report.goal_progress
    assert row.current_amount == pytest.approx(80000)
    assert row.current_amount == pytest.approx(float(await _card_value(goals, goal, user)))
    assert row.progress_percentage == pytest.approx(80)
    # 80% with two months left: on track, not one of the goals behind.
    assert row.on_track is True
    assert (report.goals_on_track, report.goals_behind) == (1, 0)
    assert report.total_current_amount == pytest.approx(80000)
    [category] = report.category_summary
    assert category.total_current == pytest.approx(80000)


async def test_a_goal_with_invested_lots_reads_their_market_value(async_session, test_user, test_category):
    user = test_user.id
    async_session.add(_income(user, test_category.id, "100000", TransactionWalletType.LIFE))
    await async_session.commit()
    goals = GoalService(async_session)
    goal = (await goals.create_goal(user, GoalCreate(
        title="Flat", category="savings", target_amount=D("1000000")))).id
    await goals.reserve(goal, user, GoalContributionCreate(amount=D("50000")))
    lot = await get_portfolio_service(async_session).add_holding(user, HoldingCreate(
        symbol="0050", name="Yuanta 50", type="etf", exchange="TWSE", currency="TWD", market="TW",
        quantity=D("100"), average_cost=D("100"),
        purchase_date=datetime(2026, 3, 2, 4, 0, tzinfo=timezone.utc), goal_id=goal,
    ))
    # The market moved: 10,000 paid is worth 15,000 now.
    await async_session.execute(update(PortfolioHolding).where(PortfolioHolding.id == lot.id)
                                .values(current_price=D("150"), total_value=D("15000")))
    await async_session.commit()

    report = await _report(async_session, user)

    [row] = report.goal_progress
    # 40,000 still reserved plus the lot at 15,000, as the card shows it.
    assert row.current_amount == pytest.approx(55000)
    assert row.current_amount == pytest.approx(float(await _card_value(goals, goal, user)))


async def test_a_goal_with_nothing_invested_still_reads_what_was_put_in(async_session, test_user, test_category):
    user = test_user.id
    async_session.add(_income(user, test_category.id, "100000", TransactionWalletType.LIFE))
    await async_session.commit()
    goals = GoalService(async_session)
    goal = (await goals.create_goal(user, GoalCreate(
        title="Trip", category="vacation", target_amount=D("60000")))).id
    await goals.reserve(goal, user, GoalContributionCreate(amount=D("30000")))

    report = await _report(async_session, user)

    [row] = report.goal_progress
    assert row.current_amount == pytest.approx(30000)
    assert row.progress_percentage == pytest.approx(50)
