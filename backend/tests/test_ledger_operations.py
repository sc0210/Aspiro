"""Editing a row moves the wallets by exactly what changed, or is refused.

Harm when broken: an expense switched to income says it saved and stays an expense;
one side of a transfer is changed and money appears from nowhere; cash cannot be
parked in Emergency at all.
"""

from datetime import date, datetime, timezone
from decimal import Decimal

import pytest
import pytest_asyncio
from pydantic import ValidationError
from sqlalchemy import select

from app.core.exceptions import BusinessLogicException, ValidationException
from app.modules.loans.models import DebtAccount, LoanAccountType
from app.modules.portfolio.models import PortfolioTransaction
from app.modules.transactions.models import (
    CategoryType,
    Transaction,
    TransactionCategory,
    TransactionType,
    TransactionWalletType,
)
from app.modules.transactions.repositories import (
    RecurringTransactionRepository,
    TransactionCategoryRepository,
    TransactionRepository,
)
from app.modules.transactions.schemas import TransactionCreate, TransactionUpdate
from app.modules.transactions.services import TransactionService
from tests.test_buy_record_follows_edit import _edit, _rows
from tests.test_goal_holdings import _buy, _no_price_fetch, _stock, funded  # noqa: F401  fixtures

D = Decimal
LIFE, EMERGENCY = TransactionWalletType.LIFE, TransactionWalletType.EMERGENCY


@pytest.fixture
def txns(async_session):
    return TransactionService(
        TransactionRepository(async_session), TransactionCategoryRepository(async_session),
        RecurringTransactionRepository(async_session))


@pytest_asyncio.fixture
async def cats(async_session):
    cats = {(name, side): TransactionCategory(name=name, type=side, color="#000000") for name, side in (
        ("Dining", CategoryType.EXPENSE), ("Salary", CategoryType.INCOME),
        ("Transfer", CategoryType.EXPENSE), ("Transfer", CategoryType.INCOME))}
    async_session.add_all(cats.values())
    await async_session.commit()
    return cats


async def _balances(session, user):
    return await TransactionRepository(session).cash_balances_twd(user)


@pytest.mark.asyncio
async def test_an_expense_switched_to_income_moves_the_wallet_by_twice_its_amount(async_session, test_user, txns, cats):
    user = test_user.id
    row = await txns.create_transaction(TransactionCreate(
        type="expense", amount=D(100), description="Refund", transaction_date=date(2026, 3, 1), category_name="Dining"), user)
    row = row["transaction"]
    assert (await _balances(async_session, user))[LIFE] == -100

    row = await txns.update_transaction(str(row.id), user, TransactionUpdate(type="income", category_name="Salary"))
    assert row.type == TransactionType.INCOME and row.category_id == cats[("Salary", CategoryType.INCOME)].id
    assert (await _balances(async_session, user))[LIFE] == 100

    # A client that sends no type, or a null one, leaves it as it is.
    for body in ({"description": "Refund 2"}, {"type": None, "description": "Refund 3"}):
        assert (await txns.update_transaction(str(row.id), user, TransactionUpdate(**body))).type == TransactionType.INCOME
    with pytest.raises(ValidationException):
        await txns.update_transaction(str(row.id), user, TransactionUpdate(type="expense"))


@pytest.mark.asyncio
async def test_a_name_on_both_sides_resolves_to_the_rows_side(async_session, test_user, txns, cats):
    sides = {side: TransactionCategory(name="Others", type=side, color="#000000") for side in CategoryType}
    async_session.add_all(sides.values())
    await async_session.commit()
    row = (await txns.create_transaction(TransactionCreate(
        type="expense", amount=D(9), description="x", transaction_date=date(2026, 3, 1), category_name="Others"), test_user.id))["transaction"]
    # The form's cache may hold the expense side's id.
    row = await txns.update_transaction(str(row.id), test_user.id, TransactionUpdate(
        type="income", category_id=str(sides[CategoryType.EXPENSE].id), category_name="Others"))
    assert row.category_id == sides[CategoryType.INCOME].id


@pytest_asyncio.fixture
async def loan(async_session, test_user):
    loan = DebtAccount(
        user_id=test_user.id, name="Car", account_type=LoanAccountType.PERSONAL_LOAN, principal_amount=D(3000),
        current_balance=D(2000), interest_rate=D(5), minimum_payment=D(100), payment_due_day=5,
        start_date=date(2026, 1, 1), currency="TWD")
    async_session.add(loan)
    await async_session.commit()
    return loan.id


async def _linked(session, user, cats, loan, kind, amount):
    row = Transaction(
        user_id=user, type=kind, wallet_type=LIFE, amount=D(amount), currency="TWD", description="loan", loan_id=loan,
        transaction_date=date(2026, 2, 1), category_id=cats[("Dining", CategoryType.EXPENSE)].id)
    session.add(row)
    await session.commit()
    return str(row.id)


async def _owed(session, loan):
    return await session.scalar(select(DebtAccount.current_balance).where(DebtAccount.id == loan))


@pytest.mark.asyncio
async def test_a_repayment_switched_to_income_leaves_its_loan(async_session, test_user, txns, cats, loan):
    row = await _linked(async_session, test_user.id, cats, loan, TransactionType.EXPENSE, 500)
    saved = await txns.update_transaction(row, test_user.id, TransactionUpdate(type="income", category_name="Salary"))
    assert saved.loan_id is None
    assert await _owed(async_session, loan) == 2500  # the 500 is owed again


@pytest.mark.asyncio
async def test_the_money_a_loan_paid_out_cannot_become_a_repayment(async_session, test_user, txns, cats, loan):
    row = await _linked(async_session, test_user.id, cats, loan, TransactionType.INCOME, 3000)
    with pytest.raises(BusinessLogicException):
        await txns.update_transaction(row, test_user.id, TransactionUpdate(type="expense", category_name="Dining"))
    assert await _owed(async_session, loan) == 2000


def test_a_row_cannot_become_a_transfer():
    with pytest.raises(ValidationError):
        TransactionUpdate(type="transfer")


@pytest.mark.asyncio
@pytest.mark.parametrize("change", [
    {"amount": D(5)}, {"wallet_type": "emergency"}, {"type": "income", "category_name": "Salary"},
    {"transaction_date": date(2026, 3, 9)}, {"loan_id": "00000000-0000-4000-8000-000000000001"},
])
async def test_one_side_of_a_transfer_does_not_change_alone(async_session, test_user, txns, cats, change):
    user = test_user.id
    await txns.create_transfer(user_id=str(user), from_wallet="life", to_wallet="emergency", amount=D(700),
                               currency="TWD", transaction_date=date(2026, 3, 1))
    before = await _balances(async_session, user)
    out = (await async_session.execute(select(Transaction).where(
        Transaction.user_id == user, Transaction.type == TransactionType.EXPENSE))).scalar_one()
    leg = str(out.id)

    with pytest.raises(BusinessLogicException):
        await txns.update_transaction(leg, user, TransactionUpdate(**change))
    assert await _balances(async_session, user) == before
    # Its own fields still save, with the money resent as it is.
    saved = await txns.update_transaction(leg, user, TransactionUpdate(amount=D("700.00"), wallet_type="life", notes="rent"))
    assert saved.notes == "rent"

    # An older transfer has no link between its sides, only the category.
    out.transfer_group_id = None
    await async_session.commit()
    with pytest.raises(BusinessLogicException):
        await txns.update_transaction(leg, user, TransactionUpdate(**change))


@pytest.mark.asyncio
async def test_cash_can_be_parked_in_emergency_and_stays_a_transfer(async_session, funded, cats):
    user, _ = funded
    before = (await _balances(async_session, user))[LIFE]
    await _buy(async_session, user, _stock(symbol="CASH-TWD", type_="cash", qty="700", cost="1", wallet_type="emergency"))
    assert (await _balances(async_session, user))[LIFE] == before - 700
    leg = (await async_session.execute(select(Transaction).where(Transaction.description.like("Transfer to%")))).scalar_one()
    assert leg.category_id == cats[("Transfer", CategoryType.EXPENSE)].id
    await _edit(async_session, user, leg.holding_id, quantity=D(800))
    await async_session.refresh(leg)
    assert (leg.amount, leg.description[:11]) == (800, "Transfer to")


@pytest.mark.asyncio
async def test_a_moved_purchase_takes_its_buy_record_along(async_session, funded):
    user, _ = funded
    lot = await _buy(async_session, user, _stock(qty="10", cost="500"))
    await _edit(async_session, user, lot, purchase_date=datetime(2026, 2, 3, 4, tzinfo=timezone.utc))
    [buy] = await _rows(async_session, lot, "buy")
    assert buy.transaction_date.date() == date(2026, 2, 3)

    # Of two buys behind one lot, only the one on the corrected day moves.
    async_session.add(PortfolioTransaction(
        portfolio_id=buy.portfolio_id, holding_id=lot, user_id=user, type="buy", symbol=buy.symbol, quantity=D(1),
        price=D(500), total_amount=D(500), currency="TWD", transaction_date=datetime(2026, 2, 20, tzinfo=timezone.utc)))
    await async_session.commit()
    await _edit(async_session, user, lot, purchase_date=datetime(2026, 1, 15, 4, tzinfo=timezone.utc))
    assert sorted(b.transaction_date.day for b in await _rows(async_session, lot, "buy")) == [15, 20]
