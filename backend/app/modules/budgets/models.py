"""A user's spending plan: one row per line of it."""

import enum
import uuid
from decimal import Decimal
from typing import Optional

from sqlalchemy import Boolean, CheckConstraint, ForeignKey, Index, Numeric, String, Uuid, text
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import BaseModel
from app.modules.transactions.spending_buckets import DEBT_CATEGORIES, EAT_CATEGORIES, HOUSING_CATEGORIES


class BudgetKind(str, enum.Enum):
    INCOME = "income"  # what a month brings in (one per user)
    INVEST = "invest"  # what goes into investments each month, from savings (one per user)
    MONTH = "month"    # a monthly limit on a group, a category, a detail of one, or a tag
    YEAR = "year"      # the same, for a calendar year: costs that do not come every month
    TOTAL = "total"    # one large plan (a wedding, a trip), followed by its tag


# A line may follow a whole group, stored in ``category`` as "group:<key>". The keys
# are the expense picker's (PICKER_GROUPS in TransactionFormFields.tsx), with loan
# payments on their own: a fixed bill would swamp the rest of "other".
GROUP = "group:"
OTHER_GROUP = GROUP + "other"
CATEGORY_GROUPS = {
    "dining": GROUP + "food", "groceries": GROUP + "food",
    "housing": GROUP + "housing", "utilities": GROUP + "housing",
    "transportation": GROUP + "transport",
    "shopping": GROUP + "shopping",
    "travel": GROUP + "travel",
    "entertainment": GROUP + "fun", "gift": GROUP + "fun",
    "loan payment": GROUP + "loan",
}


def group_of(category: Optional[str]) -> str:
    """The group a category counts in; what no other group has is "other"."""
    name = (category or "").strip().lower()
    if name in CATEGORY_GROUPS:
        return CATEGORY_GROUPS[name]
    # Older and imported spellings ("Food & Dining", 房租).
    for names, group in ((EAT_CATEGORIES, "food"), (HOUSING_CATEGORIES, "housing"), (DEBT_CATEGORIES, "loan")):
        if name in names:
            return GROUP + group
    return OTHER_GROUP


def target(category: Optional[str]) -> Optional[str]:
    """What a line on ``category`` covers: a group's only category is the group itself."""
    group = group_of(category)
    return group if list(CATEGORY_GROUPS.values()).count(group) == 1 else category


class Budget(BaseModel):
    """Amounts are TWD, like every total the app shows."""

    __tablename__ = "budgets"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    kind: Mapped[str] = mapped_column(String(10), nullable=False)
    name: Mapped[str] = mapped_column(String(60), nullable=False, default="")
    amount: Mapped[Decimal] = mapped_column(Numeric(15, 2), nullable=False)
    category: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    subcategory: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    tag: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    # Kept when money is short: the page suggests trimming the others.
    is_priority: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))
    # A monthly limit paid from money set aside before (loan payments from what was
    # borrowed), not from the month's income.
    from_savings: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))

    __table_args__ = (
        CheckConstraint("kind IN ('income', 'invest', 'month', 'year', 'total')", name="budget_kind"),
        CheckConstraint("amount > 0", name="budget_positive_amount"),
        Index("idx_budgets_user", "user_id"),
        Index("uq_budgets_one_per_user", "user_id", "kind", unique=True,
              postgresql_where=text("kind IN ('income', 'invest')"),
              sqlite_where=text("kind IN ('income', 'invest')")),
    )
