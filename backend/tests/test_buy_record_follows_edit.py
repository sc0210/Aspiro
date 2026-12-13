"""A lot's buy records follow the lot when its quantity or cost is edited.

Promise (routers/holdings.py update_holding → _sync_buy_records): after an edit,
the lot's buy records say what the lot says, for every lot, not only a goal's.

Harm when broken: twr.py reads a sold-out lot's units back from its buy records.
A lot edited from 10 to 8 units and then sold out would read as 10 bought and 8
sold, and the 2 units left over are put on another lot, so returns come out wrong.
"""

from decimal import Decimal
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app.modules.portfolio.models import PortfolioTransaction
from app.modules.portfolio.routers.holdings import update_holding
from app.modules.portfolio.schemas import HoldingUpdate
from tests.test_goal_holdings import _buy, _no_price_fetch, _sell, _stock, funded  # noqa: F401  fixtures

D = Decimal
pytestmark = [pytest.mark.asyncio, pytest.mark.database]


async def _rows(session, lot, kind):
    return (await session.execute(select(PortfolioTransaction).where(
        PortfolioTransaction.holding_id == lot, PortfolioTransaction.type == kind,
    ))).scalars().all()


async def _edit(session, user, lot, **changes):
    await update_holding(holding_id=lot, holding_updates=HoldingUpdate(**changes),
                         current_user=SimpleNamespace(id=user), session=session)


async def test_editing_an_own_lot_restates_its_buy_record(async_session, funded):
    user, _ = funded
    lot = await _buy(async_session, user, _stock(qty="10", cost="500"))

    await _edit(async_session, user, lot, quantity=D("8"), average_cost=D("520"))

    [buy] = await _rows(async_session, lot, "buy")
    assert (buy.quantity, buy.price, buy.total_amount) == (D("8"), D("520"), D("4160"))


async def test_an_edited_lot_sold_out_has_a_ledger_that_balances(async_session, funded):
    user, _ = funded
    lot = await _buy(async_session, user, _stock(qty="10", cost="500"))
    await _edit(async_session, user, lot, quantity=D("8"))

    await _sell(async_session, user, lot, "8", "550")

    bought = sum(b.quantity for b in await _rows(async_session, lot, "buy"))
    sold = sum(s.quantity for s in await _rows(async_session, lot, "sell"))
    assert bought == sold == D("8")


async def test_a_note_edit_leaves_the_buy_record_alone(async_session, funded):
    user, _ = funded
    lot = await _buy(async_session, user, _stock(qty="10", cost="500"))

    await _edit(async_session, user, lot, notes="long hold")

    [buy] = await _rows(async_session, lot, "buy")
    assert (buy.quantity, buy.price) == (D("10"), D("500"))


async def test_several_zero_cost_buys_still_take_a_quantity_edit(async_session, funded):
    user, _ = funded
    lot = await _buy(async_session, user, _stock(qty="10", cost="500"))
    [first] = await _rows(async_session, lot, "buy")
    # As an aggregated lot of two gifted buys: 5 + 5 units at no cost.
    first.quantity, first.price, first.total_amount = D("5"), D("0"), D("0")
    async_session.add(PortfolioTransaction(
        portfolio_id=first.portfolio_id, holding_id=lot, user_id=user, type="buy", symbol=first.symbol,
        quantity=D("5"), price=D("0"), total_amount=D("0"), currency="TWD",
        transaction_date=first.transaction_date,
    ))
    await async_session.commit()

    await _edit(async_session, user, lot, quantity=D("8"))

    assert sum(b.quantity for b in await _rows(async_session, lot, "buy")) == D("8")
