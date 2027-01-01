"""The spending report counts every row but transfers between the user's wallets.

A loan received and an investment purchase move the wallet balances /review shows
beside these figures. An `everyday` filter briefly left them out, and the two
cards then could not explain each other: August read NT$158k of income beside a
Life wallet up NT$635k. A transfer is the exception: one wallet gains what the
other loses, so counting both legs only inflates income and spending alike.
"""

import uuid as uuid_module
from datetime import date, datetime, timezone
from decimal import Decimal

import pytest
import pytest_asyncio

from app.modules.reports.services import ReportsService
from app.modules.transactions.models import (
    CategoryType,
    Transaction,
    TransactionCategory,
    TransactionStatus,
    TransactionType,
    TransactionWalletType,
)


def _category(name, kind):
    return TransactionCategory(id=uuid_module.uuid4(), name=name, type=kind)


def _txn(user_id, amount, kind, category, *, wallet=TransactionWalletType.LIFE, **links):
    return Transaction(
        id=uuid_module.uuid4(),
        user_id=user_id,
        category_id=category.id,
        type=kind,
        status=TransactionStatus.COMPLETED,
        amount=Decimal(str(amount)),
        currency="TWD",
        description="test",
        transaction_date=datetime(2026, 8, 10, tzinfo=timezone.utc),
        wallet_type=wallet,
        is_deleted=False,
        **links,
    )


@pytest_asyncio.fixture
async def august(async_session):
    user_id = uuid_module.uuid4()
    salary = _category("Salary", CategoryType.INCOME)
    housing = _category("Housing", CategoryType.EXPENSE)
    loan = _category("Loan Receipt", CategoryType.INCOME)
    transfer_out = _category("Transfer", CategoryType.EXPENSE)
    buy = _category("Investment Purchase", CategoryType.EXPENSE)
    transfer = uuid_module.uuid4()
    async_session.add_all([salary, housing, loan, transfer_out, buy])
    async_session.add_all([
        _txn(user_id, 60_000, TransactionType.INCOME, salary),
        _txn(user_id, 30_000, TransactionType.EXPENSE, housing),
        _txn(user_id, 1_000_000, TransactionType.INCOME, loan, loan_id=uuid_module.uuid4()),
        _txn(user_id, 50_000, TransactionType.EXPENSE, transfer_out, transfer_group_id=transfer),
        _txn(user_id, 300_000, TransactionType.EXPENSE, buy, holding_id=uuid_module.uuid4()),
    ])
    await async_session.commit()
    return user_id


@pytest.mark.asyncio
@pytest.mark.database
async def test_borrowed_and_invested_money_count_and_a_transfer_does_not(async_session, august):
    report = await ReportsService(async_session).get_spending_report(
        str(august), date(2026, 8, 1), date(2026, 8, 31), detailed=False
    )

    assert report.total_income == pytest.approx(60_000 + 1_000_000)
    assert report.total_expenses == pytest.approx(30_000 + 300_000)
    assert report.transfer_count == 1
    assert {c.category for c in report.income_breakdown} == {"Salary", "Loan Receipt"}
    assert {c.category for c in report.category_breakdown} == {"Housing", "Investment Purchase"}


@pytest.mark.asyncio
@pytest.mark.database
async def test_own_money_leaves_out_what_only_moved_the_wallets(async_session, august):
    """The totals count all but transfers; own income and living costs do not.

    The savings rate on /review is measured on these, so August's loan, its
    transfer to Emergency and its stock purchase must not read as a month that
    earned NT$1.06M and overspent.
    """
    transfer_in = _category("Transfer", CategoryType.INCOME)
    sale = _category("Investment Sale", CategoryType.INCOME)
    refund = _category("Others", CategoryType.INCOME)
    deposit = _category("Housing", CategoryType.EXPENSE)
    # Borrowed by hand: the loan-receipt category, but no loan linked.
    borrowed = _category("Loan Receipts", CategoryType.INCOME)
    given = _category("Gift", CategoryType.INCOME)
    async_session.add_all([transfer_in, sale, refund, deposit, borrowed, given])
    async_session.add_all([
        _txn(august, 50_000, TransactionType.INCOME, transfer_in,
             wallet=TransactionWalletType.EMERGENCY, transfer_group_id=uuid_module.uuid4()),
        _txn(august, 80_000, TransactionType.INCOME, sale, holding_id=uuid_module.uuid4()),
        _txn(august, 2_000, TransactionType.INCOME, refund, pass_through=True),
        _txn(august, 10_000, TransactionType.EXPENSE, deposit, pass_through=True),
        _txn(august, 200_000, TransactionType.INCOME, borrowed),
        # Family help, whatever it is filed under, is money to use, not earnings.
        _txn(august, 700_000, TransactionType.INCOME, given),
        _txn(august, 500_000, TransactionType.INCOME, refund),
    ])
    await async_session.commit()

    report = await ReportsService(async_session).get_spending_report(
        str(august), date(2026, 8, 1), date(2026, 8, 31), detailed=False
    )

    assert report.total_income == pytest.approx(60_000 + 1_000_000 + 80_000 + 2_000 + 200_000 + 700_000 + 500_000)
    assert report.own_income == pytest.approx(60_000)
    assert report.living_expenses == pytest.approx(30_000)


@pytest.mark.asyncio
@pytest.mark.database
async def test_a_month_says_how_much_of_its_spending_came_from_goal_money(async_session, august):
    """The goal plan adds it back: a trip paid from its goal was saved earlier."""
    trip = _category("Travel", CategoryType.EXPENSE)
    async_session.add(trip)
    async_session.add(_txn(august, 40_000, TransactionType.EXPENSE, trip, goal_id=uuid_module.uuid4()))
    # A goal-funded buy is not living spending, so not goal spending either.
    async_session.add(_txn(august, 9_000, TransactionType.EXPENSE, trip,
                           goal_id=uuid_module.uuid4(), holding_id=uuid_module.uuid4()))
    await async_session.commit()

    # The months are grouped by Postgres to_char(); stand in for it on SQLite.
    conn = await async_session.connection()
    await conn.run_sync(lambda sync: sync.connection.dbapi_connection.create_function(
        "to_char", 2, lambda d, _fmt: str(d)[:7]))
    [month] = await ReportsService(async_session).get_monthly_trends(
        str(august), date(2026, 8, 1), date(2026, 8, 31)
    )
    assert month.living_expenses == pytest.approx(30_000 + 40_000)
    assert month.goal_spent == pytest.approx(40_000)

