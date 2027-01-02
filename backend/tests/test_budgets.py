"""The spending plan against the ledger.

Promise (app/modules/budgets/service.py): every living cost counts against one line
at most, one-off plans stay out of the month, investing is not spending, and a plan
belongs to one user.

Harm when broken: a wedding deposit makes a month look overspent, or the page says
there is money left that was already spent.
"""

from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from uuid import uuid4

import pytest
import pytest_asyncio
from pydantic import ValidationError
from sqlalchemy import select

from app.core.exceptions import NotFoundException, ValidationException
from app.modules.budgets.models import Budget
from app.modules.budgets.schemas import BudgetWrite
from app.modules.budgets.service import BudgetService, line_for, usual
from app.modules.transactions.models import (
    CategoryType,
    Transaction,
    TransactionCategory,
    TransactionType,
    TransactionWalletType,
)

D = Decimal
TODAY = date(2026, 12, 27)


def _line(name, category=None, subcategory=None, tag=None, kind="month"):
    return SimpleNamespace(name=name, kind=kind, category=category, subcategory=subcategory, tag=tag)


def test_the_closest_line_takes_the_cost():
    lines = [_line("health", "Healthcare"), _line("gym", "Healthcare", "Fitness"),
             _line("kid", tag="kid"), _line("wedding", tag="Wedding", kind="total")]

    def taken_by(category, subcategory=None, tags=None):
        line = line_for(SimpleNamespace(category=category, subcategory=subcategory, tags=tags), lines)
        return line and line.name

    assert taken_by("Healthcare") == "health"
    assert taken_by("healthcare", "Fitness") == "gym"
    assert taken_by("Healthcare", "Fitness", ["kid"]) == "kid"
    assert taken_by("Healthcare", "Fitness", ["kid", "#wedding"]) == "wedding"
    assert taken_by("Dining", None, []) is None

    lines += [_line("rest", "group:other"), _line("eat", "group:food"), _line("shop", "Groceries")]
    assert taken_by("Dining") == "eat"
    assert taken_by("Groceries") == "shop"  # its own line is closer than the group's
    assert taken_by("Healthcare", "Fitness") == "gym"
    assert [taken_by(c) for c in ("Insurance", "Personal Care", None)] == ["rest"] * 3
    assert taken_by("Food & Dining") == "eat"  # an older spelling
    assert taken_by("Loan Payment") is None and taken_by("Utilities") is None


def test_a_usual_month_ignores_a_one_off_and_counts_empty_months():
    months = [date(2026, m, 1) for m in range(6, 12)]
    assert usual({date(2026, 9, 1): D(90000)}, months) == 0
    assert usual({m: D(500) for m in months[:5]} | {months[5]: D(90000)}, months) == 500
    assert usual({}, []) == 0


@pytest.mark.parametrize("body", [
    {"kind": "month", "name": "Gym", "amount": 6000},                       # follows nothing
    {"kind": "month", "name": " ", "amount": 6000, "category": "Dining"},   # no name
    {"kind": "total", "name": "Wedding", "amount": 9, "category": "Gift"},  # needs a tag
    {"kind": "month", "name": "Gym", "amount": 6000, "category": "group:gym"},  # no such group
    {"kind": "month", "name": "Gym", "amount": 0, "category": "Dining"},
    {"kind": "month", "name": "Gym", "amount": float("nan"), "category": "Dining"},
])
def test_a_line_that_could_not_be_followed_is_refused(body):
    with pytest.raises(ValidationError):
        BudgetWrite(**body)


def test_a_line_keeps_only_what_it_follows():
    tagged = BudgetWrite(kind="month", name="Gym", amount=1, category="Healthcare", subcategory="Fitness", tag="# gym ")
    assert (tagged.tag, tagged.category, tagged.subcategory) == ("gym", None, None)
    assert BudgetWrite(kind="income", amount=1, category="Salary", is_priority=True).category is None
    paid = {kind: BudgetWrite(kind=kind, name="Loan", amount=1, category="group:loan", from_savings=True).from_savings
            for kind in ("month", "year")}
    assert paid == {"month": True, "year": False}


@pytest_asyncio.fixture
async def ledger(async_session, test_user):
    """Income 1,000 a month and food 300 from August; a December with a deposit in it."""
    cats = {name: TransactionCategory(name=name, type=type_, color="#000000") for name, type_ in (
        ("Salary", CategoryType.INCOME), ("Dining", CategoryType.EXPENSE), ("Healthcare", CategoryType.EXPENSE),
        ("Others", CategoryType.EXPENSE), ("Investment Purchase", CategoryType.EXPENSE),
        ("Transfer", CategoryType.EXPENSE), ("Investment Sale", CategoryType.INCOME))}
    async_session.add_all(cats.values())
    await async_session.flush()

    def add(category, amount, day, tags=None, subcategory=None, **extra):
        async_session.add(Transaction(
            user_id=test_user.id, wallet_type=TransactionWalletType.LIFE, amount=D(amount), currency="TWD",
            type=TransactionType.INCOME if category in ("Salary", "Investment Sale") else TransactionType.EXPENSE,
            description=category, transaction_date=day, category_id=cats[category].id,
            tags=tags, subcategory=subcategory, **extra))

    for month in range(8, 13):
        add("Salary", "1000", date(2026, month, 5))
        add("Dining", "300", date(2026, month, 6))
    add("Healthcare", "50", date(2026, 12, 7), subcategory="Fitness")
    add("Others", "400", date(2026, 11, 7), tags=["wedding"])
    add("Others", "600", date(2026, 12, 8), tags=["wedding"])
    add("Others", "20", date(2026, 12, 9))
    add("Others", "999", date(2026, 12, 9), pass_through=True)
    add("Investment Purchase", "5000", date(2026, 12, 10))
    # As the app books them: sale proceeds link to no holding, cash parked in Emergency does.
    for month in range(9, 13):
        add("Investment Sale", "2000", date(2026, month, 11))
    add("Transfer", "700", date(2026, 12, 12), holding_id=uuid4())
    await async_session.commit()
    return test_user.id


async def _add(db, user_id, **body):
    return await BudgetService(db).save(user_id, BudgetWrite(**body))


@pytest.mark.asyncio
async def test_the_month_against_the_plan(async_session, ledger):
    await _add(async_session, ledger, kind="month", name="Food", amount=250, category="Dining")
    await _add(async_session, ledger, kind="month", name="Gym", amount=60, category="Healthcare", subcategory="Fitness",
               is_priority=True)
    await _add(async_session, ledger, kind="total", name="Wedding", amount=5000, tag="wedding")
    await _add(async_session, ledger, kind="invest", amount=4000)
    view = await BudgetService(async_session).overview(ledger, TODAY)

    # A priority line leads; a one-off plan counts every month so far.
    # (SQLite keeps created_at to the second, so the order of the other two is not fixed here.)
    assert view.lines[0].name == "Gym"
    assert {line.name: line.spent for line in view.lines} == {"Gym": 50, "Food": 300, "Wedding": 1000}
    assert view.other_spent == 20  # not the wedding, the pass-through or the holding
    assert (view.invest, view.invested) == (4000, 3000)
    assert view.income is None and view.typical_income == 1000
    # Read from September to November: August, where the ledger starts, is partial.
    assert view.typical == {"Dining": 300}  # the food group has nothing left to cover
    assert view.typical_whole == {"group:food": 300}
    assert view.typical_other == 0
    assert view.cash == 5 * 1000 - 5 * 300 - 50 - 1000 - 20 - 999 - 5000 + 4 * 2000 - 700


@pytest.mark.asyncio
async def test_usual_income_is_read_from_the_last_three_months(async_session, ledger):
    """A change of pay shows in two months, not four. Costs still take six: they come less evenly."""
    await _add(async_session, ledger, kind="month", name="Loan", amount=9, category="group:loan", from_savings=True)
    view = await BudgetService(async_session).overview(ledger, date(2027, 2, 15))  # November to January: 1,000, 1,000, 0
    assert (view.typical_income, len(view.past_months)) == (1000, 5)
    assert (await BudgetService(async_session).overview(ledger, date(2027, 3, 15))).typical_income == 0  # December to February
    assert [line.from_savings for line in view.lines] == [True]


@pytest.mark.asyncio
async def test_the_months_before_and_the_days_of_this_one(async_session, ledger):
    await _add(async_session, ledger, kind="month", name="Food", amount=250, category="Dining")
    await _add(async_session, ledger, kind="year", name="Gym", amount=600, category="Healthcare", subcategory="Fitness")
    await _add(async_session, ledger, kind="total", name="Wedding", amount=5000, tag="wedding")
    view = await BudgetService(async_session).overview(ledger, TODAY)
    assert view.past_months == ["2026-09", "2026-10", "2026-11"]  # not August, where the ledger starts
    assert {line.name: line.history for line in view.lines} == {
        "Food": [300, 300, 300], "Gym": [0, 0, 0], "Wedding": [0, 0, 0]}
    # The yearly line's cost is in its group, the wedding in none; this month comes last.
    assert view.group_months == {"group:food": [300] * 4, "group:other": [0, 0, 0, 70]}
    # The days hold what the month's own figures do: 300 on the 6th and 20 on the 9th.
    assert (len(view.daily), len(view.daily_usual)) == (27, 31)
    assert (view.daily[4], view.daily[5], view.daily[8], view.daily[-1]) == (0, 300, 320, 320)
    assert (view.daily_usual[4], view.daily_usual[5], view.daily_usual[-1]) == (0, 300, 300)


@pytest.mark.asyncio
async def test_a_longer_month_ends_on_a_shorter_ones_last_day(async_session, ledger):
    category = await async_session.scalar(select(TransactionCategory).where(TransactionCategory.name == "Others"))
    async_session.add(Transaction(
        user_id=ledger, wallet_type=TransactionWalletType.LIFE, amount=D(40), currency="TWD", type=TransactionType.EXPENSE,
        description="late", transaction_date=date(2026, 10, 31), category_id=category.id))
    await async_session.commit()
    view = await BudgetService(async_session).overview(ledger, date(2026, 11, 15))
    assert view.past_months == ["2026-09", "2026-10"]
    assert (len(view.daily), len(view.daily_usual)) == (15, 30)
    assert view.daily_usual[-1] == (300 + 340) / 2


@pytest.mark.asyncio
async def test_a_group_takes_what_no_closer_line_does(async_session, ledger):
    await _add(async_session, ledger, kind="month", name="Gym", amount=60, category="Healthcare", subcategory="Fitness")
    await _add(async_session, ledger, kind="month", name="Rest", amount=90, category="group:other")
    await _add(async_session, ledger, kind="month", name="Food", amount=400, category="group:food")
    await _add(async_session, ledger, kind="total", name="Wedding", amount=5000, tag="wedding")
    view = await BudgetService(async_session).overview(ledger, TODAY)
    assert {line.name: line.spent for line in view.lines} == {"Gym": 50, "Rest": 20, "Food": 300, "Wedding": 1000}
    assert (view.other_spent, view.typical_other) == (0, 0)


@pytest.mark.asyncio
async def test_with_no_plan_every_cost_is_other(async_session, ledger):
    view = await BudgetService(async_session).overview(ledger, TODAY)
    assert (view.lines, view.other_spent, view.typical_other) == ([], 970, 300)


@pytest.mark.asyncio
async def test_a_usual_category_leaves_out_what_a_closer_line_takes(async_session, ledger):
    await _add(async_session, ledger, kind="month", name="Out", amount=100, category="Dining", subcategory="Lunch")
    assert (await BudgetService(async_session).overview(ledger, TODAY)).typical == {"Dining": 300, "group:food": 300}
    for row in (await async_session.execute(select(Transaction).where(Transaction.description == "Dining"))).scalars():
        row.subcategory = "Lunch"
    await async_session.commit()
    assert (await BudgetService(async_session).overview(ledger, TODAY)).typical == {}


@pytest.mark.asyncio
async def test_a_figure_can_be_cleared_again(async_session, ledger):
    service = BudgetService(async_session)
    await _add(async_session, ledger, kind="invest", amount=4000)
    await service.delete(ledger, (await service.overview(ledger, TODAY)).invest_id)
    assert (await service.overview(ledger, TODAY)).invest is None


@pytest.mark.asyncio
async def test_income_is_one_figure_and_a_second_line_on_the_same_spending_is_refused(async_session, ledger):
    first = await _add(async_session, ledger, kind="income", amount=1000)
    assert (await _add(async_session, ledger, kind="income", amount=1200)).id == first.id
    food = await _add(async_session, ledger, kind="month", name="Food", amount=250, category="Dining")
    with pytest.raises(ValidationException):
        await _add(async_session, ledger, kind="month", name="Eating", amount=10, category="dining")
    # Shopping is all there is in its group; food is more than eating out.
    await _add(async_session, ledger, kind="month", name="Shop", amount=5, category="Shopping")
    with pytest.raises(ValidationException):
        await _add(async_session, ledger, kind="month", name="Shops", amount=5, category="group:shopping")
    await _add(async_session, ledger, kind="month", name="All food", amount=5, category="group:food")
    # Saving a line over itself is not a clash.
    body = BudgetWrite(kind="month", name="Food", amount=280, category="Dining")
    assert (await BudgetService(async_session).save(ledger, body, food.id)).amount == 280


@pytest.mark.asyncio
async def test_a_plan_is_its_owners(async_session, ledger):
    food = await _add(async_session, ledger, kind="month", name="Food", amount=250, category="Dining")
    service, stranger = BudgetService(async_session), uuid4()
    with pytest.raises(NotFoundException):
        await service.save(stranger, BudgetWrite(kind="month", name="X", amount=1, category="Dining"), food.id)
    with pytest.raises(NotFoundException):
        await service.delete(stranger, food.id)
    assert (await service.overview(stranger, TODAY)).lines == []
    await service.delete(ledger, food.id)
    assert (await async_session.execute(select(Budget))).scalars().all() == []


@pytest.mark.asyncio
async def test_a_yearly_limit_counts_from_1_january_and_takes_its_cost_once(async_session, ledger):
    await _add(async_session, ledger, kind="month", name="Rest", amount=90, category="group:other")
    await _add(async_session, ledger, kind="year", name="Health", amount=600, category="Healthcare")
    await _add(async_session, ledger, kind="year", name="Food", amount=3600, category="group:food")
    view = await BudgetService(async_session).overview(ledger, TODAY)
    assert {line.name: line.spent for line in view.lines} == {"Rest": 20 + 600, "Health": 50, "Food": 5 * 300}
    assert (view.other_spent, view.typical_other) == (0, 0)
    # A year is what was spent, not a usual month times 12; what Healthcare takes is not the group's.
    assert view.past_year == {"Dining": 1500, "group:food": 1500, "Healthcare": 50, "Others": 1020, "group:other": 1020}
    assert view.year_over == 0
    assert view.past_year_whole == {"group:food": 1500, "group:other": 1070}

    # On 1 January it starts again, while the last 12 months still say what to expect.
    fresh = await BudgetService(async_session).overview(ledger, date(2027, 1, 1))
    assert {line.name: line.spent for line in fresh.lines} == {"Rest": 0, "Health": 0, "Food": 0}
    assert fresh.past_year["group:food"] == 1500
    # Dated later this month: in the year's limit, not yet in the last 12 months.
    early = await BudgetService(async_session).overview(ledger, date(2026, 12, 1))
    assert next(line.spent for line in early.lines if line.name == "Food") == 1500
    assert early.past_year["group:food"] == 1200


@pytest.mark.asyncio
@pytest.mark.parametrize("limit, over", [(1500, 0), (1400, 100), (1000, 300)])
async def test_a_month_carries_only_its_own_part_of_a_yearly_overspend(async_session, ledger, limit, over):
    # 300 a month from August: with 1,000 for the year, 200 of the 500 past it was November's.
    await _add(async_session, ledger, kind="year", name="Food", amount=limit, category="group:food")
    assert (await BudgetService(async_session).overview(ledger, TODAY)).year_over == over


@pytest.mark.asyncio
async def test_a_limit_moves_between_a_month_and_a_year_but_is_never_both(async_session, ledger):
    food = await _add(async_session, ledger, kind="month", name="Food", amount=250, category="Dining")
    with pytest.raises(ValidationException):
        await _add(async_session, ledger, kind="year", name="Food", amount=3000, category="Dining")
    service, yearly = BudgetService(async_session), dict(name="Food", amount=3000, category="Dining", tag="food")
    assert (await service.save(ledger, BudgetWrite(kind="year", **yearly), food.id)).kind == "year"
    with pytest.raises(ValidationException):
        await service.save(ledger, BudgetWrite(kind="total", **yearly), food.id)


def test_the_endpoints_need_a_signed_in_user(client):
    assert client.get("/api/v1/budgets/").status_code == 401
    assert client.post("/api/v1/budgets/", json={"kind": "income", "amount": 1}).status_code == 401
