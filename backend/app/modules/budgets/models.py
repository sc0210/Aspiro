"""A user's spending plan: one row per line of it."""

import enum
import uuid
from decimal import Decimal
from typing import Optional

from sqlalchemy import Boolean, CheckConstraint, ForeignKey, Index, Numeric, String, Uuid, text
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import BaseModel


class BudgetKind(str, enum.Enum):
    INCOME = "income"  # what a month brings in (one per user)
    INVEST = "invest"  # what goes into investments each month, from savings (one per user)
    MONTH = "month"    # a monthly limit on a category, a detail of one, or a tag
    TOTAL = "total"    # one large plan (a wedding, a trip), followed by its tag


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

    __table_args__ = (
        CheckConstraint("kind IN ('income', 'invest', 'month', 'total')", name="budget_kind"),
        CheckConstraint("amount > 0", name="budget_positive_amount"),
        Index("idx_budgets_user", "user_id"),
        Index("uq_budgets_one_per_user", "user_id", "kind", unique=True,
              postgresql_where=text("kind IN ('income', 'invest')"),
              sqlite_where=text("kind IN ('income', 'invest')")),
    )
