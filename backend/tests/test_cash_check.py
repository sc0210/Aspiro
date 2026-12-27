"""Cash check: which entries are offered as the reason the books and the bank differ.

Harm when broken: the user deletes a real entry, or never sees the double one.
"""

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace
from uuid import uuid4

import pytest
import pytest_asyncio
from sqlalchemy import select

from app.modules.portfolio.models import HoldingWalletType, Portfolio, PortfolioHolding, PortfolioTransaction
from app.modules.transactions.cash_check import cash_check, repeated_pairs, unpaid_lots
from app.modules.transactions.models import Transaction, TransactionType, TransactionWalletType
from app.utils.datetime_helpers import business_today

D = Decimal
TODAY = business_today()


def _row(description, amount, day, holding=None, currency="TWD", type_="expense", category=None):
    return SimpleNamespace(id=uuid4(), category_obj=SimpleNamespace(name=category), description=description, amount=D(amount), currency=currency,
                           transaction_date=date(2026, 1, day), holding_id=holding, type=type_)


@pytest.mark.parametrize("a, b, repeated", [
    # Booked from the trade and again from the bank: prices a cent apart.
    (_row("Buy 0050 ×200 @ 50.00 TWD", "10000", 1, "h1"), _row("Buy 0050 ×200 @ 50.10 TWD", "10020", 2), True),
    (_row("Buy 0050 ×200 @ 50.00 TWD", "10000", 1, "h1"), _row("Buy 0050 ×200 @ 50.10 TWD", "10020", 2, "h2"), False),
    (_row("Buy 0050 ×200 @ 50.00 TWD", "10000", 1), _row("Buy 0050 ×199 @ 50.00 TWD", "9950", 2), False),
    (_row("Buy 0050 ×200 @ 50.00 TWD", "10000", 1), _row("Buy 0050 ×200 @ 50.00 TWD", "10000", 9), False),
    (_row("Course", "4000", 1), _row("Course", "4000", 3), True),
    (_row("Course", "4000", 1), _row("Course", "4000", 5), False),
    (_row("Metro", "30", 1), _row("Metro", "30", 1), False),
    # One sale across two lots: the app wrote both entries, and links neither to its holding.
    (_row("Sell VT", "5000", 1, type_="income", category="Investment Sale"),
     _row("Sell VT", "5000", 1, type_="income", category="Investment Sale"), False),
    (_row("Buy VT ×1 @ 90.00 USD", "2900", 1, "h1"), _row("Buy VT ×1 @ 90.00 USD", "2900", 1, "h2"), False),
    (_row("Hotel", "5000", 1), _row("Hotel", "5000", 1, currency="JPY"), False),
    (_row("Bonus", "5000", 1, type_="income"), _row("Hotel", "5000", 1), False),
])
def test_what_counts_as_entered_twice(a, b, repeated):
    assert bool(repeated_pairs([a, b], lambda row: row.amount)) is repeated


def test_one_cash_entry_pays_for_one_lot():
    def lot(symbol, day):
        return SimpleNamespace(id=uuid4(), symbol=symbol, purchase_date=datetime(2026, 1, day, 4, tzinfo=timezone.utc))

    first, second, other = lot("VT", 5), lot("VT", 6), lot("VTI", 5)
    # The second VT entry belongs to another holding, so it pays for neither.
    rows = [_row("Buy VT ×10 @ 140.00 USD", "45000", 5), _row("Buy VT ×9 @ 140.00 USD", "40000", 6, "h9")]
    assert unpaid_lots([first, second, other], rows) == [second, other]


def test_a_description_only_the_user_understands_is_not_a_buy():
    rows = [_row("Buy VT ×1.2.3 @ 100 USD", "2000", 1), _row("Buy VT ×. @ 100 USD", "3000", 1)]
    assert repeated_pairs(rows, lambda row: row.amount) == []
    tiny = [_row("Buy BTC-USD ×5e-05 @ 90,000.00 USD", "140", 1), _row("Buy BTC-USD ×0.00005 @ 90,000.00 USD", "141", 2)]
    assert repeated_pairs(tiny, lambda row: row.amount) == [tuple(tiny)]


@pytest_asyncio.fixture
async def ledger(async_session, test_user, test_category):
    """30,000 in, 5,000 spent twice, and a 9,000 buy that never took its cash."""
    portfolio = Portfolio(user_id=test_user.id, name="Main", currency="TWD")
    async_session.add(portfolio)
    await async_session.flush()

    def add(type_, amount, days_ago, description, wallet=TransactionWalletType.LIFE):
        async_session.add(Transaction(
            user_id=test_user.id, type=type_, wallet_type=wallet, amount=D(amount), currency="TWD",
            description=description, transaction_date=TODAY - timedelta(days=days_ago), category_id=test_category.id))

    def lot(symbol, type_, cost, days_ago, wallet=HoldingWalletType.PORTFOLIO):
        async_session.add(PortfolioHolding(
            portfolio_id=portfolio.id, user_id=test_user.id, wallet_type=wallet, symbol=symbol, name=symbol,
            type=type_, exchange="TWSE", currency="TWD", quantity=D(1), average_cost=D(cost), current_price=D(cost),
            total_cost=D(cost), total_value=D(cost),
            purchase_date=datetime.now(timezone.utc) - timedelta(days=days_ago)))

    add(TransactionType.INCOME, "30000", 60, "Salary")
    add(TransactionType.INCOME, "2000", 50, "Saved", TransactionWalletType.EMERGENCY)
    add(TransactionType.EXPENSE, "5000", 40, "Hotel")
    add(TransactionType.EXPENSE, "5000", 39, "Hotel")
    lot("2330", "stock", "9000", 30)
    lot("0056", "stock", "700", 90)  # before the first entry: never paid for here
    lot("CASH-TWD", "cash", "1000", 30, HoldingWalletType.EMERGENCY)
    await async_session.commit()
    return test_user.id


@pytest.mark.asyncio
async def test_without_a_gap_it_only_reads_the_books(async_session, ledger):
    check = await cash_check(async_session, ledger)
    assert (check.life, check.emergency, check.held) == (D(20000), D(2000), D(1000))
    assert not (check.repeated or check.unpaid_buys or check.exact)


@pytest.mark.asyncio
async def test_the_leads_follow_the_direction_of_the_gap(async_session, ledger):
    short = await cash_check(async_session, ledger, D("-9000"))
    assert [lot.description for lot in short.unpaid_buys] == ["Buy 2330 ×1 @ 9,000.00 TWD"]
    assert not short.repeated  # a double expense makes the books too low, not too high

    over = await cash_check(async_session, ledger, D("5000"))
    assert [(a.description, b.description) for a, b in over.repeated] == [("Hotel", "Hotel")]
    assert not over.exact  # already listed as the pair
    assert not over.unpaid_buys


@pytest.mark.asyncio
async def test_a_buy_is_offered_at_what_was_paid_then(async_session, ledger):
    # Half of it was sold since: the lot shrank to what is left, the missing cash did not.
    lot = (await async_session.execute(select(PortfolioHolding).where(PortfolioHolding.symbol == "2330"))).scalar_one()
    async_session.add(PortfolioTransaction(
        portfolio_id=lot.portfolio_id, holding_id=lot.id, user_id=ledger, type="buy", symbol="2330",
        quantity=D("2.5"), price=D(8000), total_amount=D(20000), currency="TWD", transaction_date=lot.purchase_date))
    await async_session.commit()
    [buy] = (await cash_check(async_session, ledger, D("-20000"))).unpaid_buys
    assert (buy.cost, buy.description) == (D(20000), "Buy 2330 ×2.5 @ 8,000.00 TWD")


@pytest.mark.asyncio
async def test_a_linked_payment_counts_whatever_its_day(async_session, ledger, test_category):
    lot = (await async_session.execute(select(PortfolioHolding).where(PortfolioHolding.symbol == "2330"))).scalar_one()
    async_session.add(Transaction(
        user_id=ledger, type=TransactionType.EXPENSE, wallet_type=TransactionWalletType.LIFE, amount=D(9000),
        currency="TWD", description="Buy 2330 ×1 @ 9,000.00 TWD", transaction_date=TODAY - timedelta(days=59),
        category_id=test_category.id, holding_id=lot.id))
    await async_session.commit()
    assert not (await cash_check(async_session, ledger, D("-9000"), TODAY - timedelta(days=35))).unpaid_buys


@pytest.mark.asyncio
async def test_an_entry_on_the_wrong_side_is_half_the_gap(async_session, ledger):
    # The 30,000 "income" was really spent: the books are 60,000 too high.
    check = await cash_check(async_session, ledger, D("-60000"))
    assert [e.description for e in check.exact] == ["Salary"]


@pytest.mark.asyncio
async def test_since_leaves_out_what_was_already_checked(async_session, ledger):
    check = await cash_check(async_session, ledger, D("5000"), TODAY - timedelta(days=10))
    assert not (check.repeated or check.exact)


@pytest.mark.asyncio
async def test_another_user_sees_nothing_of_it(async_session, ledger):
    check = await cash_check(async_session, uuid4(), D("-9000"))
    assert (check.life, check.held, check.unpaid_buys, check.exact) == (0, 0, [], [])


def test_the_endpoint_needs_a_signed_in_user(client):
    assert client.get("/api/v1/transactions/cash-check").status_code == 401
