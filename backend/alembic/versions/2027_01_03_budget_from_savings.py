"""A monthly limit may be paid from savings: budgets.from_savings

Revision ID: 2027_01_03_budget_from_savings
Revises: 2026_12_29_yearly_budgets
Create Date: 2027-01-03

Every line there is stays paid from the month's income.
"""

from alembic import op

revision = "2027_01_03_budget_from_savings"
down_revision = "2026_12_29_yearly_budgets"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE budgets ADD COLUMN IF NOT EXISTS from_savings BOOLEAN NOT NULL DEFAULT false")


def downgrade() -> None:
    op.execute("ALTER TABLE budgets DROP COLUMN IF EXISTS from_savings")
