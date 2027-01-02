"""Budget requests and the overview the page reads."""

from typing import Literal, Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


from .models import CATEGORY_GROUPS, GROUP, OTHER_GROUP


class BudgetWrite(BaseModel):
    kind: Literal["income", "invest", "month", "year", "total"]
    name: str = Field("", max_length=60)
    amount: float = Field(..., ge=1, le=1_000_000_000, allow_inf_nan=False)
    category: Optional[str] = Field(None, max_length=100)
    subcategory: Optional[str] = Field(None, max_length=100)
    tag: Optional[str] = Field(None, max_length=50)
    is_priority: bool = False
    from_savings: bool = False

    @field_validator("name", "category", "subcategory", "tag", mode="before")
    @classmethod
    def _trim(cls, value, info):
        if not isinstance(value, str):
            return value
        value = value.strip()
        if info.field_name == "tag":
            value = value.lstrip("#").strip()
        return value if info.field_name == "name" else (value or None)

    @model_validator(mode="after")
    def _follows_something(self):
        """What a line counts decides which fields it may carry."""
        # A yearly limit is set aside from income by twelfths, and a one-off plan is from savings anyway.
        self.from_savings = self.from_savings and self.kind == "month"
        if self.kind in ("income", "invest"):
            self.name, self.category, self.subcategory, self.tag, self.is_priority = "", None, None, None, False
            return self
        if not self.name:
            raise ValueError("Give it a name")
        if self.kind == "total" and not self.tag:
            raise ValueError("A one-off plan is followed by its tag")
        if self.tag:
            self.category = self.subcategory = None
        elif not self.category:
            raise ValueError("Choose a category or a tag to follow")
        elif self.category.startswith(GROUP):
            if self.category not in {OTHER_GROUP, *CATEGORY_GROUPS.values()}:
                raise ValueError("Unknown group")
            self.subcategory = None
        return self


class BudgetLine(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    kind: str
    name: str
    amount: float
    category: Optional[str]
    subcategory: Optional[str]
    tag: Optional[str]
    is_priority: bool
    from_savings: bool
    # This month's, or this year's; for a one-off plan, everything so far.
    spent: float = 0
    # What the same line would have counted in each of the overview's past_months (0 for a one-off plan).
    history: list[float] = []


class BudgetOverview(BaseModel):
    """This month against the plan, and what a usual month looks like (TWD)."""

    month: str
    cash: float
    # The user's own figure, or None: then the median of the last three finished months stands in.
    income: Optional[float]
    income_id: Optional[UUID]
    typical_income: float
    # Planned per month, or None; and what went in this month, less what was sold.
    invest: Optional[float]
    invest_id: Optional[UUID]
    invested: float
    lines: list[BudgetLine]
    # Living costs no line follows: this month's, and a usual month's.
    other_spent: float
    typical_other: float
    # This month's spending past a yearly limit; the limit itself is set aside by twelfths.
    year_over: float
    # A usual month per category and per group ("group:food"), to set a limit by.
    typical: dict[str, float]
    # The same per group, with what a limit on one of its categories takes.
    typical_whole: dict[str, float]
    # The same two over the last 12 months, summed: to set a yearly limit by.
    past_year: dict[str, float]
    past_year_whole: dict[str, float]
    # The finished months a usual one is read from, oldest first ("2026-07").
    past_months: list[str]
    # Everything but one-off plans, per group: each of past_months, then this month.
    group_months: dict[str, list[float]]
    # What counts against the month (no yearly line, no one-off plan), added up day by day:
    # this month through today, and the median of past_months through the last day.
    daily: list[float]
    daily_usual: list[float]
