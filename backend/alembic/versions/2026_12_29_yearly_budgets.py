"""Yearly limits: budgets.kind may be 'year'

Revision ID: 2026_12_29_yearly_budgets
Revises: 2026_12_28_deposit_maturity
Create Date: 2026-12-28

Widens the check on kind; no row changes. Going back turns a yearly limit into its
twelfth per month, so none is lost.
"""

from alembic import op

revision = "2026_12_29_yearly_budgets"
down_revision = "2026_12_28_deposit_maturity"
branch_labels = None
depends_on = None


def _allow(kinds: str) -> None:
    op.execute("ALTER TABLE budgets DROP CONSTRAINT IF EXISTS budget_kind")
    op.execute(f"ALTER TABLE budgets ADD CONSTRAINT budget_kind CHECK (kind IN ({kinds}))")


def upgrade() -> None:
    _allow("'income', 'invest', 'month', 'year', 'total'")


def downgrade() -> None:
    op.execute("UPDATE budgets SET kind = 'month', amount = round(amount / 12, 2) WHERE kind = 'year'")
    _allow("'income', 'invest', 'month', 'total'")
