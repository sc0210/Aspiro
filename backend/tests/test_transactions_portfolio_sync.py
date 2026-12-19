"""Editing or deleting a ledger row never reaches into a portfolio holding.

The holding is the only owner of its own figures (portfolio routers): a linked
buy leg changes or goes only through its holding, which takes the position
lock, refuses a lot already partly sold and withdraws every linked leg.

The transactions router used to guess a holding from an unlinked row that read
"Buy SYMBOL ×QTY @ PRICE CUR" (same symbol, same purchase day) and then, in a
session of its own, deactivate that holding on delete, or write the one buy's
quantity and price onto it on any edit, a notes change included.

Harm when broken: deleting a stray or re-imported "Buy" row makes a real lot
vanish while its own cash leg stays spent, and editing one shrinks a lot of
several buys to that single buy's quantity.
"""

from datetime import date, datetime, timezone
from decimal import Decimal
from unittest.mock import patch
from uuid import uuid4

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import select

from app.modules.portfolio.models import HoldingWalletType, Portfolio, PortfolioHolding
from app.modules.transactions.models import Transaction, TransactionType, TransactionWalletType

pytestmark = [pytest.mark.asyncio, pytest.mark.api]

D = Decimal
BUY_DAY = datetime(2026, 3, 5, tzinfo=timezone.utc)


@pytest_asyncio.fixture
async def lot_and_stray_row(async_session, test_user, test_category):
    """A 30-unit 0050 lot bought on BUY_DAY, and an unlinked expense that reads
    like one of its buys (a legacy or re-imported row): ids only."""
    portfolio = Portfolio(id=uuid4(), user_id=test_user.id, name="P", currency="TWD", is_active=True)
    async_session.add(portfolio)
    await async_session.flush()
    holding = PortfolioHolding(
        id=uuid4(), portfolio_id=portfolio.id, user_id=test_user.id, symbol="0050",
        name="Yuanta Taiwan 50", type="etf", exchange="TWSE", currency="TWD", market="TW",
        wallet_type=HoldingWalletType.PORTFOLIO, quantity=D("30"), average_cost=D("140"),
        current_price=D("150"), total_cost=D("4200"), total_value=D("4500"),
        gain_loss=D("300"), gain_loss_percentage=D("7.14"), is_active=True,
        purchase_date=BUY_DAY,
    )
    row = Transaction(
        id=uuid4(), user_id=test_user.id, type=TransactionType.EXPENSE,
        wallet_type=TransactionWalletType.LIFE, amount=D("1500"), currency="TWD",
        description="Buy 0050 ×10 @ 150.00 TWD", transaction_date=date(2026, 3, 5),
        category_id=test_category.id,
    )
    async_session.add_all([holding, row])
    await async_session.commit()
    return holding.id, row.id


@pytest_asyncio.fixture
async def api(async_session, test_user, override_get_async_session):
    from app.core.database import get_async_session, get_db
    from app.main import app
    from app.modules.users.dependencies import get_current_active_user, get_optional_current_user

    app.dependency_overrides[get_current_active_user] = lambda: test_user
    app.dependency_overrides[get_optional_current_user] = lambda: test_user
    app.dependency_overrides[get_async_session] = override_get_async_session
    app.dependency_overrides[get_db] = override_get_async_session

    async def same_session():
        yield async_session

    # Anything that opens its own session reaches this test's database, so a
    # write to the holding from outside the request would show up here.
    with patch("app.core.database.get_db", same_session):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as c:
            yield c
    app.dependency_overrides.clear()


async def _holding(async_session, holding_id):
    async_session.expire_all()
    return (await async_session.execute(
        select(PortfolioHolding).where(PortfolioHolding.id == holding_id)
    )).scalar_one()


async def test_editing_the_row_leaves_the_lot_alone(api, async_session, lot_and_stray_row):
    holding_id, row_id = lot_and_stray_row

    r = await api.put(f"/api/v1/transactions/{row_id}", json={"notes": "moved to the right category"})

    assert r.status_code == 200, r.text
    holding = await _holding(async_session, holding_id)
    assert (holding.quantity, holding.average_cost) == (D("30"), D("140"))
    assert holding.is_active is True


async def test_deleting_the_row_leaves_the_lot_alone(api, async_session, lot_and_stray_row):
    holding_id, row_id = lot_and_stray_row

    r = await api.delete(f"/api/v1/transactions/{row_id}")

    assert r.status_code == 204, r.text
    holding = await _holding(async_session, holding_id)
    assert holding.is_active is True
    assert holding.quantity == D("30")
    row = (await async_session.execute(select(Transaction).where(Transaction.id == row_id))).scalar_one()
    assert row.is_deleted is True
