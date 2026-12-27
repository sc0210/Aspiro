"""Fixed deposits: Life -> Emergency transfers with a maturity day.

A deposit is open while its two rows carry ``matures_on``. Nothing comes back by
itself: banks renew a deposit as often as they pay it out, and only the user
knows the interest. The day before it matures they are told, and settle it with
one tap: back to Life (TransactionService.return_deposit) or renewed.
"""

import logging
from datetime import date, timedelta
from typing import Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.notifications.models import Notification, NotificationPriority, NotificationType
from app.modules.notifications.services import create_notification
from app.utils.datetime_helpers import business_today

from .models import Transaction, TransactionType
from .repositories import TransactionRepository

logger = logging.getLogger(__name__)

# How many days before it matures the user hears of it.
DAYS_AHEAD = 7


def _open_deposits():
    """One row per open deposit: the side that left Life."""
    return (
        select(Transaction)
        .where(
            Transaction.matures_on.isnot(None),
            Transaction.type == TransactionType.EXPENSE,
            *TransactionRepository.countable_conditions(),
        )
        .order_by(Transaction.matures_on, Transaction.transaction_date, Transaction.id)
    )


async def open_deposits(session: AsyncSession, user_id) -> list[Transaction]:
    """The user's open deposits, the first to mature first."""
    return list((await session.execute(_open_deposits().where(Transaction.user_id == user_id))).scalars().all())


async def generate_deposit_reminders(session: AsyncSession, *, reference_date: Optional[date] = None) -> int:
    """Notify once per maturity day of each deposit maturing within DAYS_AHEAD (or already matured).

    Flushes but does not commit, like the other producers. Renewing a deposit
    gives it a new day, so it is told of again then.
    """
    today = reference_date or business_today()
    due = (await session.execute(
        _open_deposits().where(Transaction.matures_on <= today + timedelta(days=DAYS_AHEAD))
    )).scalars().all()
    created = 0
    for deposit in due:
        day = deposit.matures_on.isoformat()
        told = (await session.execute(
            select(Notification).where(
                Notification.type == NotificationType.PAYMENT_DUE,
                Notification.related_entity_type == "deposit",
                Notification.related_entity_id == deposit.id,
            )
        )).scalars().all()
        if any((n.data or {}).get("matures_on") == day for n in told):
            continue
        if await create_notification(  # None when the user muted this type
            session,
            user_id=deposit.user_id,
            type=NotificationType.PAYMENT_DUE,
            priority=NotificationPriority.MEDIUM,
            title="🏦 Deposit matures " + ("on " + day if deposit.matures_on > today else "today"
                                           if deposit.matures_on == today else "(since " + day + ")"),
            message=f"{deposit.description}: {deposit.currency} {deposit.amount:,.0f}. "
                    "Move it back to Life or renew it.",
            action_url="/goals#deposits",
            related_entity_type="deposit",
            related_entity_id=deposit.id,
            data={"matures_on": day, "amount": str(deposit.amount), "currency": deposit.currency},
        ):
            created += 1
    logger.info("Deposit reminders: %d due, created %d notifications", len(due), created)
    return created
