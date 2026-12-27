"""Dashboard endpoints against a user with real income, spending, a holding and a loan."""

from datetime import datetime, time, timedelta, timezone
from decimal import Decimal
from uuid import uuid4

import pytest
import pytest_asyncio
from sqlalchemy import select

from app.modules.loans.models import DebtAccount, LoanAccountType
from app.modules.portfolio.models import HoldingWalletType, Portfolio, PortfolioHolding
from app.modules.transactions.models import (
    Transaction, TransactionCategory, TransactionType, TransactionWalletType,
)
from app.utils.datetime_helpers import business_today

pytestmark = [pytest.mark.asyncio, pytest.mark.database]
BASE = "/api/v1/dashboard"


@pytest_asyncio.fixture
async def world(async_session, test_user, seed_categories):
    cats = {c.name: c for c in (await async_session.execute(select(TransactionCategory))).scalars()}
    today = business_today()

    def txn(kind, amount, cat, days_ago, wallet=TransactionWalletType.LIFE, desc="x"):
        return Transaction(
            id=uuid4(), user_id=test_user.id, amount=Decimal(amount), type=kind, wallet_type=wallet,
            category_id=cats[cat].id, transaction_date=today - timedelta(days=days_ago), description=desc)

    async_session.add_all([
        txn(TransactionType.INCOME, "50000", "Salary", 3),
        txn(TransactionType.EXPENSE, "1200", "Food & Dining", 2),
        txn(TransactionType.EXPENSE, "800", "Food & Dining", 1),
        txn(TransactionType.EXPENSE, "3000", "Housing", 1),
        txn(TransactionType.INCOME, "5000", "Salary", 2, wallet=TransactionWalletType.EMERGENCY),
    ])
    pf = Portfolio(id=uuid4(), user_id=test_user.id, name="P", currency="TWD", is_active=True, is_default=True)
    async_session.add(pf)
    await async_session.flush()
    async_session.add(PortfolioHolding(
        id=uuid4(), portfolio_id=pf.id, user_id=test_user.id, symbol="0050", name="ETF", type="etf",
        exchange="TWSE", currency="TWD", market="TW", wallet_type=HoldingWalletType.PORTFOLIO,
        quantity=Decimal("10"), average_cost=Decimal("100"), current_price=Decimal("150"),
        total_cost=Decimal("1000"), total_value=Decimal("1500"), gain_loss=Decimal("500"),
        gain_loss_percentage=Decimal("50"), is_active=True,
        purchase_date=datetime.combine(today - timedelta(days=30), time.min, tzinfo=timezone.utc)))
    async_session.add(DebtAccount(
        id=uuid4(), user_id=test_user.id, name="Loan", account_type=LoanAccountType.PERSONAL_LOAN,
        principal_amount=Decimal("10000"), current_balance=Decimal("10000"), interest_rate=Decimal("2"),
        minimum_payment=Decimal("500"), payment_due_day=5, start_date=today - timedelta(days=60),
        is_deleted=False))
    await async_session.commit()


def get(client, path, **params):
    r = client.get(f"{BASE}{path}", params=params)
    assert r.status_code == 200, (path, params, r.status_code, r.text[:300])
    return r.json()["data"]


@pytest.mark.parametrize("period", ["7d", "14d", "month", "30d", "90d", "6m", "1y", "ytd"])
async def test_stats_every_period(authenticated_client, world, period):
    data = get(authenticated_client, "/stats", period=period)
    assert data


async def test_stats_report_cash_flow_and_the_three_wallets(authenticated_client, world):
    d = get(authenticated_client, "/stats", period="90d")
    assert (d["totalIncome"], d["totalExpenses"]) == (55000.0, 5000.0)
    assert (d["life_wallet"], d["portfolio_wallet"], d["emergency_wallet"]) == (45000.0, 1500.0, 5000.0)
    assert d["total_asset"] == d["life_wallet"] + d["portfolio_wallet"] + d["emergency_wallet"]
    assert d["total_debt"] == 10000.0 and d["netWorth"] == d["total_asset"] - d["total_debt"]
    assert d["investment_total"] == d["portfolio_wallet"]


@pytest.mark.parametrize("period", ["7d", "14d", "month", "30d", "90d", "6m", "1y", "ytd"])
async def test_historical_trends_every_period(authenticated_client, world, period):
    data = get(authenticated_client, "/historical-trends", period=period)
    assert data["dataPoints"]


async def test_historical_trends_income_and_expense_land_on_their_days(authenticated_client, world):
    points = {p["date"][:10]: p for p in get(authenticated_client, "/historical-trends", period="14d")["dataPoints"]}
    today = business_today()
    assert float(points[(today - timedelta(days=3)).isoformat()]["income"]) == 50000
    assert float(points[(today - timedelta(days=1)).isoformat()]["expenses"]) == 3800
    assert float(points[(today - timedelta(days=2)).isoformat()]["expenses"]) == 1200


async def test_spending_by_category_ranks_by_amount(authenticated_client, world):
    data = get(authenticated_client, "/spending-by-category", period="30d")
    assert [(c["name"], c["amount"], c["percentage"], c["transaction_count"]) for c in data["categories"]] == [
        ("Housing", 3000.0, 60.0, 1), ("Food & Dining", 2000.0, 40.0, 2)]
    assert data["total_amount"] == 5000.0


async def test_spending_by_category_force_refresh(authenticated_client, world):
    assert get(authenticated_client, "/spending-by-category", period="30d", force_refresh=True)


async def test_income_by_category(authenticated_client, world):
    data = get(authenticated_client, "/income-by-category", period="30d")
    assert [(c["name"], c["amount"]) for c in data["categories"]] == [("Salary", 55000.0)]


async def test_a_transfer_moves_the_wallets_but_is_neither_income_nor_spending(authenticated_client, async_session, test_user, world):
    cat = TransactionCategory(id=uuid4(), name="Transfer", type="expense")
    async_session.add(cat)
    await async_session.flush()
    group, day = uuid4(), business_today() - timedelta(days=2)
    async_session.add_all([
        Transaction(id=uuid4(), user_id=test_user.id, amount=Decimal("20000"), type=kind, wallet_type=wallet, category_id=cat.id,
                    transaction_date=day, description="deposit", transfer_group_id=group)
        for kind, wallet in ((TransactionType.EXPENSE, TransactionWalletType.LIFE), (TransactionType.INCOME, TransactionWalletType.EMERGENCY))])
    await async_session.commit()

    d = get(authenticated_client, "/stats", period="90d")
    assert (d["totalIncome"], d["totalExpenses"]) == (55000.0, 5000.0)
    assert (d["life_wallet"], d["emergency_wallet"]) == (25000.0, 25000.0)
    for path in ("/spending-by-category", "/income-by-category"):
        assert "Transfer" not in {c["name"] for c in get(authenticated_client, path, period="30d")["categories"]}
    points = {p["date"][:10]: p for p in get(authenticated_client, "/historical-trends", period="14d")["dataPoints"]}
    moved = points[day.isoformat()]
    assert (float(moved["income"]), float(moved["expenses"])) == (5000, 1200)
    assert float(points[business_today().isoformat()]["balance"]) == 50000


async def test_recent_activity(authenticated_client, world):
    get(authenticated_client, "/recent-activity", limit=5)


@pytest.mark.parametrize("method,path", [
    ("get", "/overview"), ("get", "/upcoming-events"), ("get", "/monthly-trend"), ("post", "/refresh"),
])
async def test_the_demo_only_routes_are_gone(authenticated_client, method, path):
    """They served fixtures to everyone and nothing called them."""
    assert getattr(authenticated_client, method)(f"{BASE}{path}").status_code == 404


async def test_wallet_trends_include_all_three_wallets(authenticated_client, world):
    points = {p["date"][:10]: p for p in get(authenticated_client, "/wallet-trends", period="14d")["dataPoints"]}
    last = points[business_today().isoformat()]
    assert float(last["lifeWallet"]) == 50000 - 1200 - 800 - 3000
    assert float(last["emergencyWallet"]) == 5000
    assert float(last["debtBalance"]) == 10000


async def _boom(*args, **kwargs):
    raise RuntimeError("database went away")


@pytest.mark.parametrize("path,target", [
    ("/wallet-trends", "app.modules.dashboard.services.DashboardService.get_wallet_trends"),
    ("/historical-trends", "app.modules.dashboard.services.DashboardService.get_historical_trends"),
    ("/spending-by-category",
     "app.modules.transactions.repositories.TransactionRepository.get_category_breakdown"),
    ("/income-by-category",
     "app.modules.transactions.repositories.TransactionRepository.get_category_breakdown"),
])
async def test_a_failed_read_is_a_500_not_an_empty_chart(authenticated_client, world, monkeypatch, path, target):
    """An empty 200 read as "nothing recorded", so the cards' failure states never showed."""
    monkeypatch.setattr(target, _boom)
    r = authenticated_client.get(f"{BASE}{path}", params={"period": "30d"})
    assert r.status_code == 500, r.text[:300]


@pytest.mark.parametrize("path,target", [
    ("/wallet-trends",
     "app.modules.transactions.repositories.TransactionRepository.twd_rates_for_conditions"),
    ("/historical-trends",
     "app.modules.transactions.repositories.TransactionRepository.twd_rates_for_conditions"),
    ("/stats", "app.modules.portfolio.day_change.resolve_day_change"),
])
async def test_a_read_failing_inside_the_service_is_a_500(authenticated_client, world, monkeypatch, path, target):
    """The service caught these itself and answered empty or zero, so the
    router's 500 above only fired when the whole method was replaced."""
    monkeypatch.setattr(target, _boom)
    r = authenticated_client.get(f"{BASE}{path}", params={"period": "30d"})
    assert r.status_code == 500, r.text[:300]
