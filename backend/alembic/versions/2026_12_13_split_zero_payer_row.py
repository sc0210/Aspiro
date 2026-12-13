"""A split's payer row may read 0

Revision ID: 2026_12_13_split_zero_payer_row
Revises: 2026_12_12_finance_report_email
Create Date: 2026-12-13

transactions.check_positive_amount now allows 0: the payer's row when they paid
the whole bill for their partner stays as the record of the payment and counts
0 as their spending. Not tied to the split link: deleting the partner's account
nulls that link (ON DELETE SET NULL), and closing the split unlinks it, and the
row must survive both. Input schemas still require > 0. No data changes.
"""

from alembic import op

revision = "2026_12_13_split_zero_payer_row"
down_revision = "2026_12_12_finance_report_email"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("check_positive_amount", "transactions", type_="check")
    op.create_check_constraint("check_positive_amount", "transactions", "amount >= 0")


def downgrade() -> None:
    # Fails while a 0 row exists: close or cancel those splits first.
    op.drop_constraint("check_positive_amount", "transactions", type_="check")
    op.create_check_constraint("check_positive_amount", "transactions", "amount > 0")
