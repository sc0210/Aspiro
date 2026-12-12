"""Opt-in switch for the emailed finance report

Revision ID: 2026_12_12_finance_report_email
Revises: 2026_12_11_price_market_labels
Create Date: 2026-12-12

notification_preferences.finance_report_email: the user asked, in Settings, for
the weekly brief and monthly review of their own money by email. Off for every
existing row, since nobody has agreed yet. A column on an existing table, which
already has RLS, so no new policy.
"""

import sqlalchemy as sa
from alembic import op

revision = "2026_12_12_finance_report_email"
down_revision = "2026_12_11_price_market_labels"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "notification_preferences",
        sa.Column("finance_report_email", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("notification_preferences", "finance_report_email")
