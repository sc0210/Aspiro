"""A user's spending plan: budgets

Revision ID: 2026_12_27_budgets
Revises: 2026_12_13_split_zero_payer_row
Create Date: 2026-12-27

One row per line of the plan (app/modules/budgets/models.py). No ledger column:
what a line has used is read from the transactions.
RLS enabled with no policy, like every table here (the backend bypasses it).
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision = "2026_12_27_budgets"
down_revision = "2026_12_13_split_zero_payer_row"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    if not sa.inspect(bind).has_table("budgets"):
        op.create_table(
            "budgets",
            sa.Column("id", UUID(as_uuid=True), primary_key=True),
            sa.Column("user_id", UUID(as_uuid=True),
                      sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("kind", sa.String(10), nullable=False),
            sa.Column("name", sa.String(60), nullable=False, server_default=""),
            sa.Column("amount", sa.Numeric(15, 2), nullable=False),
            sa.Column("category", sa.String(100), nullable=True),
            sa.Column("subcategory", sa.String(100), nullable=True),
            sa.Column("tag", sa.String(50), nullable=True),
            sa.Column("is_priority", sa.Boolean, nullable=False, server_default=sa.text("false")),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False,
                      server_default=sa.text("CURRENT_TIMESTAMP")),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False,
                      server_default=sa.text("CURRENT_TIMESTAMP")),
            sa.CheckConstraint("kind IN ('income', 'invest', 'month', 'total')", name="budget_kind"),
            sa.CheckConstraint("amount > 0", name="budget_positive_amount"),
        )
    existing = {i["name"] for i in sa.inspect(bind).get_indexes("budgets")}
    if "idx_budgets_user" not in existing:
        op.create_index("idx_budgets_user", "budgets", ["user_id"])
    if "uq_budgets_one_per_user" not in existing:
        op.create_index("uq_budgets_one_per_user", "budgets", ["user_id", "kind"], unique=True,
                        postgresql_where=sa.text("kind IN ('income', 'invest')"))
    if bind.dialect.name == "postgresql":
        op.execute("ALTER TABLE public.budgets ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_table("budgets")
