"""The usual month: behind the emergency fund's cover and the spending alert."""

import uuid as uuid_module
from datetime import date
from decimal import Decimal

import pytest

from app.modules.transactions.models import (
    CategoryType, Transaction, TransactionCategory, TransactionStatus, TransactionType, TransactionWalletType,
)
from app.modules.transactions.repositories import TransactionRepository

pytestmark = pytest.mark.database


async def _usual(session, rows, today):
    user_id, food = uuid_module.uuid4(), TransactionCategory(id=uuid_module.uuid4(), name="Dining", type=CategoryType.EXPENSE)
    session.add(food)
    for day, amount in rows:
        session.add(Transaction(
            id=uuid_module.uuid4(), user_id=user_id, category_id=food.id, type=TransactionType.EXPENSE,
            status=TransactionStatus.COMPLETED, amount=Decimal(amount), currency="TWD", description="meal",
            transaction_date=day, wallet_type=TransactionWalletType.LIFE, is_deleted=False))
    await session.commit()
    return await TransactionRepository(session).usual_living_costs(user_id, today)


@pytest.mark.asyncio
async def test_a_month_just_begun_does_not_set_the_rate(async_session):
    rows = [(date(2026, 8, 1), 1), (date(2026, 10, 5), 30_000), (date(2026, 11, 5), 60_000), (date(2027, 1, 1), 600)]
    # October to December, December with nothing in it.
    assert await _usual(async_session, rows, date(2027, 1, 2)) == 30_000


@pytest.mark.asyncio
async def test_the_partial_first_month_is_left_out(async_session):
    rows = [(date(2026, 11, 20), 9_000), (date(2026, 12, 5), 40_000)]
    assert await _usual(async_session, rows, date(2027, 1, 2)) == 40_000
    assert await _usual(async_session, rows[:1], date(2026, 11, 30)) is None


@pytest.mark.asyncio
async def test_nothing_spent_has_no_rate(async_session):
    assert await _usual(async_session, [], date(2027, 1, 2)) is None
