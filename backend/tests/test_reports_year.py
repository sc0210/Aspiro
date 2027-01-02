"""The year behind /review: by month, on the user's own money, grouped as the budget page is."""

import uuid as uuid_module
from datetime import date
from decimal import Decimal

import pytest

from app.modules.budgets.service import BudgetService
from app.modules.dashboard.services import DashboardService
from app.modules.reports.services import ReportsService
from app.modules.transactions.models import (
    CategoryType,
    Transaction,
    TransactionCategory,
    TransactionStatus,
    TransactionType,
    TransactionWalletType,
)
from app.modules.transactions.repositories import TransactionRepository

pytestmark = pytest.mark.database

TODAY = date(2026, 6, 15)


async def _ledger(session, rows):
    """rows: (day, category, kind, amount, extra columns)."""
    user_id = uuid_module.uuid4()
    categories = {}
    for day, name, kind, amount, *extra in rows:
        if name not in categories:
            categories[name] = TransactionCategory(id=uuid_module.uuid4(), name=name, type=CategoryType(kind.value))
            session.add(categories[name])
        session.add(Transaction(
            id=uuid_module.uuid4(), user_id=user_id, category_id=categories[name].id, type=kind,
            status=TransactionStatus.COMPLETED, amount=Decimal(str(amount)), currency="TWD", description=name.lower(),
            transaction_date=day, wallet_type=TransactionWalletType.LIFE, is_deleted=False, **(extra[0] if extra else {})))
    await session.commit()
    return str(user_id)


OUT, IN = TransactionType.EXPENSE, TransactionType.INCOME


@pytest.mark.asyncio
async def test_each_month_holds_its_own_living_costs_and_income(async_session):
    user = await _ledger(async_session, [
        (date(2025, 11, 30), "Dining", OUT, 999),
        (date(2026, 1, 5), "Salary", IN, 50_000),
        (date(2026, 1, 9), "Dining", OUT, 3_000),
        (date(2026, 1, 20), "Groceries", OUT, 1_000),
        (date(2026, 6, 1), "Housing", OUT, 9_000),
        (date(2026, 6, 2), "Gift", IN, 700_000),
        # Neither of these is spending: a buy without its link, and a transfer.
        (date(2026, 1, 7), "Investment Purchase", OUT, 26_000),
        (date(2026, 1, 8), "Transfer", OUT, 40_000, {"transfer_group_id": uuid_module.uuid4()}),
    ])
    year = await ReportsService(async_session).get_year(user, 2026, today=TODAY)

    assert (year.elapsed, year.finished, year.first_month, year.first_year) == (6, 5, 1, 2025)
    assert year.spending == {"group:food": [4_000, 0, 0, 0, 0, 0], "group:housing": [0, 0, 0, 0, 0, 9_000]}
    assert year.income == {"Salary": [50_000, 0, 0, 0, 0, 0], "Gift": [0, 0, 0, 0, 0, 700_000]}


@pytest.mark.asyncio
async def test_a_month_reads_the_same_as_on_the_budget_page(async_session):
    user = await _ledger(async_session, [
        (date(2025, 12, 1), "Dining", OUT, 1),
        (date(2026, 5, 9), "Dining", OUT, 3_000),
        (date(2026, 5, 9), "Shopping", OUT, 2_000),
        (date(2026, 5, 7), "Investment Purchase", OUT, 26_000),
    ])
    year = await ReportsService(async_session).get_year(user, 2026, today=TODAY)
    budget = await BudgetService(async_session).overview(uuid_module.UUID(user), today=TODAY)

    may = budget.past_months.index("2026-05")
    assert {g: v[4] for g, v in year.spending.items()} == {
        g: v[may] for g, v in budget.group_months.items() if v[may]}


@pytest.mark.asyncio
async def test_the_first_year_starts_where_the_ledger_does(async_session):
    user = await _ledger(async_session, [(date(2025, 10, 3), "Dining", OUT, 100)])
    year = await ReportsService(async_session).get_year(user, 2025, today=TODAY)
    assert (year.elapsed, year.finished, year.first_month) == (12, 12, 11)  # October is partial


@pytest.mark.asyncio
async def test_large_expenses_leave_out_rent_and_loans(async_session):
    user = await _ledger(async_session, [
        *[(date(2026, m, 1), "Housing", OUT, 20_000) for m in range(1, 7)],
        *[(date(2026, m, 1), "Loan Payment", OUT, 30_000) for m in range(1, 7)],
        *[(date(2026, m, 2), "Dining", OUT, 500) for m in range(1, 7)],
        (date(2026, 3, 3), "Shopping", OUT, 40_000),
    ])
    year = await ReportsService(async_session).get_year(user, 2026, today=TODAY)
    assert [(row.date, row.category, row.amount) for row in year.large] == [("2026-03-03", "Shopping", 40_000)]


@pytest.mark.asyncio
async def test_nothing_is_large_before_a_month_has_finished(async_session):
    user = await _ledger(async_session, [
        (date(2025, 1, 1), "Dining", OUT, 1), (date(2026, 1, 2), "Dining", OUT, 150)])
    assert (await ReportsService(async_session).get_year(user, 2026, today=date(2026, 1, 2))).large == []


@pytest.mark.asyncio
async def test_repaid_principal_is_kept_apart_from_what_was_spent(async_session):
    loan = uuid_module.uuid4()
    user = await _ledger(async_session, [
        (date(2026, 1, 1), "Others", IN, 500_000),
        (date(2026, 1, 1), "Loan Payment", OUT, 900, {"loan_id": loan, "principal_portion": Decimal("800")}),
        (date(2026, 2, 1), "Loan Payment", OUT, 1_000, {"loan_id": loan, "principal_portion": Decimal("700")}),
        (date(2026, 3, 1), "Loan Payment", OUT, 1_000, {"loan_id": loan}),
        (date(2026, 3, 1), "Dining", OUT, 50),
    ])
    year = await ReportsService(async_session).get_year(user, 2026, today=TODAY)
    assert (year.opening_income, year.opening_spending) == ({"Others": 500_000}, 100)
    assert year.principal[:3] == [800, 700, 1_000]  # no split stored: the whole payment came off
    assert year.spending["group:loan"][:3] == [100, 300, 0]
    assert year.loan_payments[:3] == [900, 1_000, 1_000]
    # The same months from the report the month view and the dashboard read: cash out whole, principal beside it.
    got = await TransactionRepository(async_session).get_summary(user, date(2026, 1, 1), TODAY)
    assert (got["living_expenses"], got["loan_principal"]) == (2_950, 2_500)
    assert (year.entries, year.days) == (5, 3)


@pytest.mark.asyncio
async def test_a_loan_repaid_under_another_category_is_no_large_expense(async_session):
    user = await _ledger(async_session, [
        (date(2026, 1, 1), "Dining", OUT, 100), (date(2026, 2, 1), "Dining", OUT, 100),
        (date(2026, 2, 2), "Others", OUT, 9_000, {"loan_id": uuid_module.uuid4()}),
    ])
    year = await ReportsService(async_session).get_year(user, 2026, today=TODAY)
    assert "Others" not in [row.category for row in year.large]
    assert year.loan_payments[1] == 9_000


@pytest.mark.asyncio
async def test_a_transfer_is_one_entry(async_session):
    move = {"transfer_group_id": uuid_module.uuid4()}
    user = await _ledger(async_session, [
        (date(2026, 2, 1), "Transfer", OUT, 10, move), (date(2026, 2, 1), "Move in", IN, 10, move), (date(2026, 2, 2), "Dining", OUT, 5)])
    year = await ReportsService(async_session).get_year(user, 2026, today=TODAY)
    assert (year.entries, year.days) == (2, 2)


@pytest.mark.asyncio
async def test_an_empty_ledger_is_an_empty_year(async_session):
    year = await ReportsService(async_session).get_year(str(uuid_module.uuid4()), 2026, today=TODAY)
    assert year.spending == {} and year.income == {} and year.large == []


@pytest.mark.asyncio
async def test_balances_can_be_read_for_a_calendar_year(async_session):
    user = await _ledger(async_session, [
        (date(2024, 12, 30), "Salary", IN, 100),
        (date(2025, 3, 1), "Salary", IN, 50),
    ])
    trend = await DashboardService(async_session).get_wallet_trends(user_id=user, year=2025)
    assert (len(trend.data_points), trend.data_points[0].date, trend.data_points[-1].date) == (365, "2025-01-01", "2025-12-31")
    assert (float(trend.data_points[0].life_wallet), float(trend.data_points[-1].life_wallet)) == (100, 150)


def test_the_report_comes_in_the_standard_envelope(authenticated_client):
    body = authenticated_client.get("/api/v1/reports/year?year=2025").json()
    assert body["success"] is True and body["data"]["firstMonth"] >= 1


def test_a_year_to_come_is_refused(authenticated_client):
    for path in ("/api/v1/reports/year?year=2100", "/api/v1/dashboard/wallet-trends?year=2100"):
        assert authenticated_client.get(path).status_code == 422


@pytest.mark.asyncio
async def test_what_was_invested_is_the_spending_that_is_not_living_or_pass_through(async_session):
    holding = uuid_module.uuid4()
    user = await _ledger(async_session, [
        (date(2026, 1, 7), "Investment Purchase", OUT, 26_000),  # an older buy, without its link
        (date(2026, 2, 3), "Others", OUT, 5_000, {"holding_id": holding}),
        (date(2026, 2, 4), "Investment Sale", IN, 9_000, {"holding_id": holding}),
        (date(2026, 2, 5), "Dining", OUT, 300),
        (date(2026, 2, 6), "Shopping", OUT, 700, {"pass_through": True}),
        (date(2026, 2, 7), "Investment Purchase", OUT, 800, {"pass_through": True}),
        (date(2026, 2, 8), "Transfer", OUT, 40_000, {"transfer_group_id": uuid_module.uuid4()}),
    ])
    service = ReportsService(async_session)
    year = await service.get_year(user, 2026, today=TODAY)
    assert year.invested == [26_000, 5_000, 0, 0, 0, 0]

    # The month review reads its figure as what living costs and pass-through leave.
    month = await service.get_spending_report(user, date_from=date(2026, 2, 1), date_to=date(2026, 2, 28), detailed=False)
    passed = next(c.amount for c in month.category_breakdown if c.category == "Pass-through")
    assert float(month.total_expenses) - float(month.living_expenses) - float(passed) == year.invested[1]
