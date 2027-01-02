"""The plan against the ledger.

Every living cost counts once: a row goes to the first line that follows it, one-off
plans before monthly and yearly limits, a tag before a detail, a detail before a whole category,
a category before its group.
So a wedding deposit does not eat the month's "Others", and Healthcare leaves alone
what Healthcare · Fitness already took. What no line follows is ``other``.
The same spending has a monthly or a yearly limit, never both.

Investments are apart: buying a holding is not spending, and it is planned from
savings rather than from the month's income.
"""

from calendar import monthrange
from collections import defaultdict
from datetime import date
from decimal import Decimal
from itertools import accumulate
from statistics import median
from typing import Dict, Iterable, List, Optional
from uuid import UUID

from dateutil.relativedelta import relativedelta
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import NotFoundException, ValidationException
from app.modules.transactions.models import TransactionType
from app.modules.transactions.repositories import TransactionRepository
from app.utils.datetime_helpers import business_today
from app.utils.fx_sql import to_twd, twd_rates_for

from .models import Budget, BudgetKind, group_of, target
from .repositories import BudgetRepository
from .schemas import BudgetLine, BudgetOverview, BudgetWrite

ZERO = Decimal("0")
# Finished months a usual month is read from.
USUAL_MONTHS = 6
# And for income: pay moves in steps, and half a year back it may be another job's.
INCOME_MONTHS = 3
MAX_LINES = 50
# A limit may change between these; every other kind is kept.
PERIODS = {BudgetKind.MONTH.value, BudgetKind.YEAR.value}


def _same(a: Optional[str], b: Optional[str]) -> bool:
    return (a or "").strip().lower() == (b or "").strip().lower()


def line_for(row, lines: List[Budget]) -> Optional[Budget]:
    """The one line a living cost counts against, or None."""
    tags = {str(tag).strip().lstrip("#").lower() for tag in (row.tags or [])}

    def rank(line: Budget) -> Optional[int]:
        if line.tag:
            if line.tag.lower() not in tags:
                return None
            return 0 if line.kind == BudgetKind.TOTAL.value else 1
        if line.category == group_of(row.category):
            return 4
        if not _same(line.category, row.category):
            return None
        if not line.subcategory:
            return 3
        return 2 if _same(line.subcategory, row.subcategory) else None

    ranked = [(r, i) for i, line in enumerate(lines) if (r := rank(line)) is not None]
    return lines[min(ranked)[1]] if ranked else None


def usual(by_month: Dict[date, Decimal], months: List[date]) -> Decimal:
    """The median month, a month with nothing counted as 0: a one-off bill sets no level."""
    return Decimal(str(median([by_month.get(m, ZERO) for m in months]))) if months else ZERO


class BudgetService:
    def __init__(self, db: AsyncSession):
        self.db = db
        self.repo = BudgetRepository(db)

    async def save(self, user_id: UUID, data: BudgetWrite, budget_id: Optional[UUID] = None) -> Budget:
        lines = await self.repo.for_user(user_id)
        budget = next((line for line in lines if line.id == budget_id), None)
        if budget_id is not None and budget is None:
            raise NotFoundException("Budget")
        if budget is not None and budget.kind != data.kind and not {budget.kind, data.kind} <= PERIODS:
            raise ValidationException("A budget keeps its kind. Delete it and add a new one.")
        if data.kind in (BudgetKind.INCOME.value, BudgetKind.INVEST.value):
            # One each: saving it again changes it.
            budget = budget or next((line for line in lines if line.kind == data.kind), None)
        else:
            for line in lines:
                if line is budget or line.kind in (BudgetKind.INCOME.value, BudgetKind.INVEST.value):
                    continue
                if (_same(line.tag, data.tag) and _same(target(line.category), target(data.category))
                        and _same(line.subcategory, data.subcategory)):
                    raise ValidationException(f"“{line.name}” already follows the same spending.")
        if budget is None:
            if len(lines) >= MAX_LINES:
                raise ValidationException(f"A plan holds up to {MAX_LINES} lines.")
            budget = Budget(user_id=user_id)
            self.db.add(budget)
        for field, value in data.model_dump().items():
            setattr(budget, field, Decimal(str(value)) if field == "amount" else value)
        await self.db.commit()
        await self.db.refresh(budget)
        return budget

    async def delete(self, user_id: UUID, budget_id: UUID) -> None:
        budget = await self.repo.owned(user_id, budget_id)
        if budget is None:
            raise NotFoundException("Budget")
        await self.db.delete(budget)
        await self.db.commit()

    async def overview(self, user_id: UUID, today: Optional[date] = None) -> BudgetOverview:
        today = today or business_today()
        this = today.replace(day=1)
        end = today.replace(day=monthrange(today.year, today.month)[1])
        plan = await self.repo.for_user(user_id)
        fixed = {line.kind: line for line in plan
                 if line.kind in (BudgetKind.INCOME.value, BudgetKind.INVEST.value)}
        lines = [line for line in plan if line.kind not in fixed]

        first = await self.repo.first_day(user_id)
        # The month the ledger starts in is partial, so it is left out.
        months = [m for n in range(1, USUAL_MONTHS + 1)
                  if first and (m := this - relativedelta(months=n)) > first.replace(day=1)]
        # A year back always reaches 1 January, and every usual month.
        year_ago = today - relativedelta(years=1) + relativedelta(days=1)
        living = await self.repo.living(
            user_id, year_ago, end, tagged_before=any(line.kind == BudgetKind.TOTAL.value for line in lines))
        paid = months[:INCOME_MONTHS]  # the latest first
        income = await self.repo.income(user_id, paid[-1], this - relativedelta(days=1)) if paid else []
        investing = await self.repo.investing(user_id, this, end)
        rates = await twd_rates_for(self.db, {row.currency for row in [*living, *income, *investing]})

        def twd(row) -> Decimal:
            return Decimal(str(to_twd(row.amount, row.currency, rates)))

        def monthly(rows: Iterable) -> Dict[date, Decimal]:
            sums: Dict[date, Decimal] = defaultdict(lambda: ZERO)
            for row in rows:
                sums[row.day.replace(day=1)] += twd(row)
            return sums

        since = {BudgetKind.MONTH.value: this, BudgetKind.YEAR.value: this.replace(month=1)}
        spent: Dict[UUID, Decimal] = defaultdict(lambda: ZERO)
        yearly_now: Dict[UUID, Decimal] = defaultdict(lambda: ZERO)  # what this month added to a yearly line
        unfollowed, by_category, by_group = [], defaultdict(list), defaultdict(list)
        by_line, whole_group, by_day = defaultdict(list), defaultdict(list), defaultdict(lambda: defaultdict(lambda: ZERO))
        for row in living:
            line = line_for(row, lines)
            whole = line is not None and line.kind == BudgetKind.TOTAL.value
            if line is not None and row.day >= since.get(line.kind, date.min):
                spent[line.id] += twd(row)
                if line.kind == BudgetKind.YEAR.value and row.day >= this:
                    yearly_now[line.id] += twd(row)
            if row.day < year_ago or whole:
                continue
            whole_group[group_of(row.category)].append(row)
            if line is not None:
                by_line[line.id].append(row)
            if line is None or line.kind == BudgetKind.MONTH.value:
                # A longer month's last days count on this month's last one.
                by_day[row.day.replace(day=1)][min(row.day.day, end.day)] += twd(row)
            if line is None or not (line.tag or line.subcategory):
                # What a limit on the whole category would have to cover.
                by_category[row.category or "Others"].append(row)
                group = group_of(row.category)
                by_group[group].append(row)
                if line is None or line.category == group:  # not what a category's own limit takes
                    by_category[group].append(row)
            if line is None:
                unfollowed.append(row)
        other = monthly(unfollowed)

        def usual_of(rows_by: Dict[str, list]) -> Dict[str, float]:
            return {name: float(level) for name, rows in rows_by.items() if (level := usual(monthly(rows), months)) > 0}

        def past_year_of(rows_by: Dict[str, list]) -> Dict[str, float]:
            # Not what is dated later this month: a monthly bill would count 13 times.
            return {name: float(sum((twd(row) for row in rows if row.day <= today), ZERO)) for name, rows in rows_by.items()}

        past = months[::-1]

        def month_by_month(rows: list, over: List[date]) -> List[float]:
            sums = monthly(rows)
            return [float(sums[m]) for m in over]

        def running(month: date) -> List[Decimal]:
            return list(accumulate(by_day[month][day] for day in range(1, end.day + 1)))

        balances = await TransactionRepository(self.db).cash_balances_twd(user_id)
        return BudgetOverview(
            month=this.strftime("%Y-%m"),
            cash=float(sum(balances.values(), ZERO)),
            income=getattr(fixed.get(BudgetKind.INCOME.value), "amount", None),
            income_id=getattr(fixed.get(BudgetKind.INCOME.value), "id", None),
            typical_income=float(usual(monthly(income), paid)),
            invest=getattr(fixed.get(BudgetKind.INVEST.value), "amount", None),
            invest_id=getattr(fixed.get(BudgetKind.INVEST.value), "id", None),
            # The bridge books a buy as an expense and a sale as an income.
            invested=float(sum((twd(r) if r.type == TransactionType.EXPENSE else -twd(r) for r in investing), ZERO)),
            lines=[BudgetLine.model_validate(line).model_copy(update={
                "spent": float(spent[line.id]), "history": month_by_month(by_line[line.id], past)})
                   for line in lines],
            other_spent=float(other.get(this, ZERO)),
            typical_other=float(usual(other, months)),
            year_over=float(sum((min(yearly_now[line.id], max(spent[line.id] - line.amount, ZERO))
                                 for line in lines if line.kind == BudgetKind.YEAR.value), ZERO)),
            typical=usual_of(by_category),
            typical_whole=usual_of(by_group),
            past_year=past_year_of(by_category),
            past_year_whole=past_year_of(by_group),
            past_months=[m.strftime("%Y-%m") for m in past],
            group_months={group: month_by_month(rows, [*past, this]) for group, rows in whole_group.items()},
            daily=[float(v) for v in running(this)[:today.day]],
            daily_usual=[float(median(day)) for day in zip(*(running(m) for m in past))],
        )
