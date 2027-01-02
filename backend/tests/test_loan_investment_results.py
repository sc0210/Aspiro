"""What borrowing to invest has made so far: which purchases a loan pays for, and the sum."""

from datetime import date, datetime, timezone
from decimal import Decimal as D
from uuid import uuid4

import pytest

from app.modules.goals.models import Goal, GoalCategory
from app.modules.loans.investment_results import Lot, match_lots
from app.modules.loans.models import DebtAccount, LoanAccountType, LoanStatus
from app.modules.loans.service import get_loan_service
from app.modules.portfolio.models import (
    HistoricalPrice, HoldingWalletType, Portfolio, PortfolioHolding, PortfolioTransaction,
)
from app.modules.transactions.models import (
    CategoryType, Transaction, TransactionCategory, TransactionType, TransactionWalletType,
)

A, B = "loan-a", "loan-b"


def lot(day, cost, value=None, symbol="0050"):
    return Lot(symbol, day, D(cost), D(cost if value is None else value))


def test_a_loan_takes_only_what_was_bought_in_its_window():
    got = match_lots([(A, date(2025, 2, 10), D(1000))], [
        lot(date(2025, 2, 9), 100), lot(date(2025, 2, 10), 200, 180), lot(date(2025, 3, 12), 300, 330), lot(date(2025, 3, 13), 400)])
    assert (got[A].invested, got[A].value) == (D(500), D(510))


def test_it_stops_at_the_amount_lent():
    """The purchase that goes past it counts for the share the loan covered."""
    got = match_lots([(A, date(2025, 2, 1), D(300))], [lot(date(2025, 2, 2), 200), lot(date(2025, 2, 3), 200, 100, "VT")])
    assert (got[A].invested, got[A].value, got[A].symbols) == (D(300), D(250), ["0050", "VT"])


def test_two_loans_never_count_the_same_purchase_twice():
    got = match_lots([(B, date(2025, 2, 2), D(500)), (A, date(2025, 2, 1), D(300))], [lot(date(2025, 2, 3), 400)])
    assert (got[A].invested, got[B].invested) == (D(300), D(100))


def _holding(portfolio, user, symbol, day, quantity, cost, price, currency="TWD", wallet=HoldingWalletType.PORTFOLIO, active=True):
    return PortfolioHolding(
        id=uuid4(), portfolio_id=portfolio.id, user_id=user.id, symbol=symbol, name=symbol, type="etf", exchange="TWSE",
        currency=currency, market="TW" if currency == "TWD" else "US", wallet_type=wallet,
        quantity=D(quantity), average_cost=D(cost), current_price=D(price), is_active=active,
        purchase_date=datetime.combine(day, datetime.min.time(), tzinfo=timezone.utc))


@pytest.mark.asyncio
@pytest.mark.database
async def test_purchases_sales_interest_and_fees_add_up(async_session, test_user, monkeypatch):
    async def usd_today(self, from_currency, to_currency, *args, **kwargs):
        return D("33")
    monkeypatch.setattr("app.utils.exchange_rate_service.ExchangeRateService.get_exchange_rate", usd_today)
    start = date(2025, 2, 10)
    loan = DebtAccount(
        id=uuid4(), user_id=test_user.id, name="Loan", account_type=LoanAccountType.PERSONAL_LOAN, principal_amount=D(100000),
        current_balance=D(99000), interest_rate=D(5), minimum_payment=D(1400), payment_due_day=19, start_date=start,
        term_months=84, currency="TWD", status=LoanStatus.ACTIVE)
    portfolio = Portfolio(id=uuid4(), user_id=test_user.id, name="P", currency="TWD", is_active=True)
    fee_category = TransactionCategory(id=uuid4(), name="Loan Payment", type=CategoryType.EXPENSE, is_system=True)
    async_session.add_all([loan, portfolio, fee_category])
    await async_session.flush()
    sold = _holding(portfolio, test_user, "2330", date(2025, 2, 12), 0, 1000, 1, active=False)
    goal = Goal(id=uuid4(), user_id=test_user.id, title="Trip", category=GoalCategory.OTHER, target_amount=D(5000))
    async_session.add(goal)
    await async_session.flush()
    paid_by_goal = _holding(portfolio, test_user, "VOO", date(2025, 2, 11), 1, 5000, 1)
    paid_by_goal.goal_id = goal.id
    when = datetime(2025, 2, 12, 4, tzinfo=timezone.utc)
    async_session.add_all([
        _holding(portfolio, test_user, "0050", date(2025, 2, 11), 100, 100, 90),  # -1,000
        _holding(portfolio, test_user, "VT", date(2025, 2, 13), 10, 100, 100, "USD"),  # 31 -> 33: +2,000
        sold,  # 10 bought at 1,000, sold for 1,100 less 50 of fees: +950
        paid_by_goal,
        _holding(portfolio, test_user, "CASH", date(2025, 2, 11), 1, 9999, 1, wallet=HoldingWalletType.EMERGENCY),
        HistoricalPrice(symbol="TWD=X", exchange="FX", market="FX", date=date(2025, 2, 13), close=D(31), source="test", currency="TWD"),
        *(PortfolioTransaction(
            id=uuid4(), portfolio_id=portfolio.id, holding_id=sold.id, user_id=test_user.id, type=kind, symbol="2330",
            exchange="TWSE", quantity=D(10), price=D(price), total_amount=D(price) * 10, fees=D(fees), taxes=D(0),
            currency="TWD", transaction_date=day, lot_ids=lots)
          for kind, price, fees, day, lots in (("buy", 1000, 0, when, None), ("sell", 1100, 50, when.replace(month=4), [str(sold.id)]))),
        *(Transaction(
            id=uuid4(), user_id=test_user.id, type=TransactionType.EXPENSE, wallet_type=TransactionWalletType.LIFE, amount=D(amount),
            currency="TWD", transaction_date=day, description="x", category_id=fee_category.id, is_deleted=gone, **extra)
          for amount, day, gone, extra in (
              (1400, date(2025, 3, 10), False, {"loan_id": loan.id, "principal_portion": D(1000), "interest_portion": D(400)}),
              (1400, date(2025, 4, 10), True, {"loan_id": loan.id, "principal_portion": D(1000), "interest_portion": D(400)}),
              (300, start, False, {}),
              (700, date(2025, 3, 1), False, {}))),
    ])
    await async_session.commit()

    [got] = await get_loan_service(async_session).investment_results(test_user.id, [loan.id, uuid4()])

    assert got.symbols == ["0050", "2330", "VT"]
    assert (got.invested, got.gain) == (10000 + 10000 + 31000, -1000 + 950 + 2000)
    assert (got.interest_paid, got.fees) == (400, 300)
    # One payment linked by hand has no split, so the sum would be short: say it is not known.
    async_session.add(Transaction(
        id=uuid4(), user_id=test_user.id, type=TransactionType.EXPENSE, wallet_type=TransactionWalletType.LIFE, amount=D(1400),
        currency="TWD", transaction_date=date(2025, 5, 10), description="x", loan_id=loan.id, category_id=fee_category.id))
    # An old loan repaid the day this one was drawn is no opening fee.
    async_session.add(Transaction(
        id=uuid4(), user_id=test_user.id, type=TransactionType.EXPENSE, wallet_type=TransactionWalletType.LIFE, amount=D(30000),
        currency="TWD", transaction_date=start, description="x", category_id=fee_category.id))
    await async_session.commit()
    [got] = await get_loan_service(async_session).investment_results(test_user.id, [loan.id])
    assert (got.interest_paid, got.fees) == (None, 0)
    # Someone else's loan is not answered for.
    assert await get_loan_service(async_session).investment_results(uuid4(), [loan.id]) == []


@pytest.mark.database
def test_the_route_is_not_read_as_a_loan_id(authenticated_client):
    r = authenticated_client.get("/api/v1/loans/investment-results", params={"loan_ids": [str(uuid4())]})
    assert r.status_code == 200, r.text
    assert r.json()["data"] == []
