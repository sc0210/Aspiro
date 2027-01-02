"""The usual month: behind the emergency fund's cover and the spending alert."""

import uuid as uuid_module
from datetime import date
from decimal import Decimal

import pytest

from app.modules.loans.models import DebtAccount, LoanAccountType, LoanStatus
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


@pytest.mark.asyncio
async def test_a_loan_repaid_early_is_no_usual_cost(async_session):
    """Its monthly payment is, once a month: that cash leaves every month. A card's minimum is no measure of its cost."""
    user_id = uuid_module.uuid4()
    payment = TransactionCategory(id=uuid_module.uuid4(), name="Loan Payment", type=CategoryType.EXPENSE)
    loan, card = (DebtAccount(
        id=uuid_module.uuid4(), user_id=user_id, name="Loan", account_type=kind,
        principal_amount=Decimal(90_000), current_balance=Decimal(0), interest_rate=Decimal(5), minimum_payment=Decimal(1_000),
        payment_due_day=5, start_date=date(2026, 1, 5), currency="TWD", status=LoanStatus.PAID_OFF)
        for kind in (LoanAccountType.PERSONAL_LOAN, LoanAccountType.CREDIT_CARD))
    async_session.add_all([payment, loan, card])
    for day, amount, to in (
        (date(2026, 9, 5), 1_000, loan), (date(2026, 10, 5), 700, loan), (date(2026, 11, 5), 61_000, loan),  # in one payment
        (date(2026, 12, 5), 1_000, loan), (date(2026, 12, 20), 60_000, loan),  # in two
        (date(2026, 12, 21), 3_000, card),
    ):
        async_session.add(Transaction(
            id=uuid_module.uuid4(), user_id=user_id, category_id=payment.id, type=TransactionType.EXPENSE,
            status=TransactionStatus.COMPLETED, amount=Decimal(amount), currency="TWD", description="payment", loan_id=to.id,
            transaction_date=day, wallet_type=TransactionWalletType.LIFE, is_deleted=False))
    await async_session.commit()
    repo = TransactionRepository(async_session)
    assert await repo.usual_living_costs(user_id, date(2027, 1, 2)) == 1_900  # 700, 1,000 and 1,000 + 3,000
    december = await repo.get_summary(str(user_id), date(2026, 12, 1), date(2026, 12, 31))
    assert (december["living_expenses"], december["loan_prepaid"]) == (64_000, 60_000)


@pytest.mark.asyncio
async def test_what_a_goal_paid_for_is_no_usual_cost(async_session):
    """Saved for in earlier months, and outside the cash Cash lasts counts. A loan cleared
    from a goal comes off once, not as goal money and again as a loan repaid early."""
    user_id, goal = uuid_module.uuid4(), uuid_module.uuid4()
    food = TransactionCategory(id=uuid_module.uuid4(), name="Dining", type=CategoryType.EXPENSE)
    payment = TransactionCategory(id=uuid_module.uuid4(), name="Loan Payment", type=CategoryType.EXPENSE)
    loan = DebtAccount(
        id=uuid_module.uuid4(), user_id=user_id, name="Loan", account_type=LoanAccountType.PERSONAL_LOAN,
        principal_amount=Decimal(90_000), current_balance=Decimal(0), interest_rate=Decimal(5),
        minimum_payment=Decimal(1_000), payment_due_day=5, start_date=date(2026, 1, 5), currency="TWD",
        status=LoanStatus.PAID_OFF)
    async_session.add_all([food, payment, loan])
    for day, amount, category, goal_id, loan_id in (
        (date(2026, 9, 10), 2_000, food, None, None),
        (date(2026, 10, 10), 2_000, food, None, None), (date(2026, 10, 20), 300_000, food, goal, None),
        (date(2026, 11, 10), 2_000, food, None, None),
        (date(2026, 11, 5), 1_000, payment, None, loan.id), (date(2026, 11, 20), 60_000, payment, goal, loan.id),
    ):
        async_session.add(Transaction(
            id=uuid_module.uuid4(), user_id=user_id, category_id=category.id, type=TransactionType.EXPENSE,
            status=TransactionStatus.COMPLETED, amount=Decimal(amount), currency="TWD", description="x",
            goal_id=goal_id, loan_id=loan_id, transaction_date=day, wallet_type=TransactionWalletType.LIFE,
            is_deleted=False))
    await async_session.commit()
    repo = TransactionRepository(async_session)
    # September starts the ledger, so it is left out: October's 2,000 and November's 1,000 + 2,000.
    assert await repo.usual_living_costs(user_id, date(2026, 12, 2)) == 2_500
    november = await repo.get_summary(str(user_id), date(2026, 11, 1), date(2026, 11, 30))
    assert (november["living_expenses"], november["loan_prepaid"], november["goal_spent"]) == (63_000, 0, 60_000)
