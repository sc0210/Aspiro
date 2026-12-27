"""The day a fixed deposit matures: transactions.matures_on

Revision ID: 2026_12_28_deposit_maturity
Revises: 2026_12_27_budgets
Create Date: 2026-12-27

Null on every existing row. Indexed only where set: few rows are open deposits,
and the daily reminder reads all users' at once.
"""

import sqlalchemy as sa
from alembic import op

revision = "2026_12_28_deposit_maturity"
down_revision = "2026_12_27_budgets"
branch_labels = None
depends_on = None


def upgrade() -> None:
    columns = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("transactions")}
    if "matures_on" not in columns:
        op.add_column("transactions", sa.Column("matures_on", sa.Date(), nullable=True))
    op.execute(
        "CREATE INDEX IF NOT EXISTS idx_transactions_matures_on "
        "ON transactions (matures_on) WHERE matures_on IS NOT NULL"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS idx_transactions_matures_on")
    op.drop_column("transactions", "matures_on")
