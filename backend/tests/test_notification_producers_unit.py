"""Payment-due reminders and spending alerts, against the in-memory DB."""

from datetime import date
from decimal import Decimal
from uuid import uuid4

import pytest
from sqlalchemy import select

from app.modules.loans.models import DebtAccount, LoanAccountType, LoanStatus
from app.modules.loans.reminders import (
    DEFAULT_DAYS_AHEAD,
    _format_amount,
    _paid_this_cycle,
    generate_payment_due_reminders,
)
from app.modules.notifications.models import Notification, NotificationPriority, NotificationType
from app.modules.transactions.models import Transaction, TransactionType, TransactionWalletType
from app.modules.transactions.spending_alerts import generate_spending_alerts

pytestmark = [pytest.mark.asyncio, pytest.mark.database]

TODAY = date(2026, 10, 15)


def loan(user, *, due_day, balance="1000", status=LoanStatus.ACTIVE, deleted=False, name="Mortgage"):
    return DebtAccount(
        id=uuid4(), user_id=user.id, name=name, account_type=LoanAccountType.PERSONAL_LOAN,
        principal_amount=Decimal("5000"), current_balance=Decimal(balance),
        interest_rate=Decimal("2"), minimum_payment=Decimal("12500"), payment_due_day=due_day,
        start_date=date(2025, 1, 1), status=status, is_deleted=deleted)


async def notes(session):
    return (await session.execute(select(Notification))).scalars().all()


def test_amount_formatting():
    assert _format_amount(Decimal("12500"), "TWD") == "TWD 12,500"
    assert _format_amount("oops", "TWD") == "TWD oops"


class TestPaymentDue:
    async def test_due_today_is_high_priority(self, async_session, test_user):
        async_session.add(loan(test_user, due_day=15))
        await async_session.commit()
        assert await generate_payment_due_reminders(async_session, reference_date=TODAY) == 1
        (n,) = await notes(async_session)
        assert n.priority == NotificationPriority.HIGH and "today" in n.title
        assert n.data["due_date"] == "2026-10-15" and n.related_entity_type == "loan"

    async def test_two_days_out_is_medium_and_pluralised(self, async_session, test_user):
        async_session.add(loan(test_user, due_day=17))
        await async_session.commit()
        await generate_payment_due_reminders(async_session, reference_date=TODAY)
        (n,) = await notes(async_session)
        assert n.priority == NotificationPriority.MEDIUM and "in 2 days" in n.title

    async def test_one_day_out_is_singular_and_high(self, async_session, test_user):
        async_session.add(loan(test_user, due_day=16))
        await async_session.commit()
        await generate_payment_due_reminders(async_session, reference_date=TODAY)
        (n,) = await notes(async_session)
        assert "in 1 day" in n.title and "days" not in n.title and n.priority == NotificationPriority.HIGH

    async def test_outside_window_is_skipped(self, async_session, test_user):
        async_session.add(loan(test_user, due_day=15 + DEFAULT_DAYS_AHEAD + 2))
        await async_session.commit()
        assert await generate_payment_due_reminders(async_session, reference_date=TODAY) == 0

    async def test_paid_off_deleted_and_inactive_loans_are_ignored(self, async_session, test_user):
        async_session.add_all([
            loan(test_user, due_day=17, balance="0", name="zero"),
            loan(test_user, due_day=17, deleted=True, name="deleted"),
            loan(test_user, due_day=17, status=LoanStatus.PAID_OFF, name="paid"),
            loan(test_user, due_day=17, name="live"),  # positive control: same day, passes every filter
        ])
        await async_session.commit()
        assert await generate_payment_due_reminders(async_session, reference_date=TODAY) == 1
        (n,) = await notes(async_session)
        assert n.message.startswith("live:")

    async def test_running_twice_does_not_duplicate(self, async_session, test_user):
        async_session.add(loan(test_user, due_day=17))
        await async_session.commit()
        assert await generate_payment_due_reminders(async_session, reference_date=TODAY) == 1
        assert await generate_payment_due_reminders(async_session, reference_date=TODAY) == 0
        assert len(await notes(async_session)) == 1

    async def test_next_cycle_reminds_again(self, async_session, test_user):
        async_session.add(loan(test_user, due_day=17))
        await async_session.commit()
        await generate_payment_due_reminders(async_session, reference_date=TODAY)
        assert await generate_payment_due_reminders(async_session, reference_date=date(2026, 11, 15)) == 1


    @staticmethod
    def _payment(user, category, account, when, deleted=False):
        return Transaction(
            id=uuid4(), user_id=user.id, amount=Decimal("12500"), type=TransactionType.EXPENSE,
            wallet_type=TransactionWalletType.LIFE, category_id=category.id, transaction_date=when,
            description="payment", loan_id=account.id, is_deleted=deleted)

    async def test_paid_early_this_cycle_is_not_reminded(self, async_session, test_user, test_category):
        account = loan(test_user, due_day=17)
        async_session.add(account)
        async_session.add(self._payment(test_user, test_category, account, date(2026, 10, 10)))
        await async_session.commit()
        assert await generate_payment_due_reminders(async_session, reference_date=TODAY) == 0

    async def test_last_cycles_payment_still_reminds(self, async_session, test_user, test_category):
        account = loan(test_user, due_day=17)
        async_session.add(account)
        async_session.add(self._payment(test_user, test_category, account, date(2026, 9, 25)))  # September's, paid late
        await async_session.commit()
        assert await generate_payment_due_reminders(async_session, reference_date=TODAY) == 1

    async def test_deleted_or_other_loans_payments_do_not_count(self, async_session, test_user, test_category):
        account, other = loan(test_user, due_day=17), loan(test_user, due_day=25, name="Car")
        async_session.add_all([account, other])
        async_session.add_all([
            self._payment(test_user, test_category, account, date(2026, 10, 10), deleted=True),
            self._payment(test_user, test_category, other, date(2026, 10, 10)),
        ])
        await async_session.commit()
        assert await generate_payment_due_reminders(async_session, reference_date=TODAY) == 1
        (n,) = await notes(async_session)
        assert n.message.startswith("Mortgage:")


@pytest.mark.parametrize("due_day, due, last, paid", [
    (12, date(2027, 1, 12), None, False),
    (12, date(2027, 1, 12), date(2026, 12, 27), False),  # midpoint of a 31-day cycle: still last cycle's
    (12, date(2027, 1, 12), date(2026, 12, 28), True),
    (31, date(2027, 2, 28), date(2027, 2, 14), False),   # previous due date clamps to Jan 31
    (31, date(2027, 2, 28), date(2027, 2, 15), True),
])
async def test_paid_this_cycle_matches_the_dashboard_rule(due_day, due, last, paid):
    assert _paid_this_cycle(due_day, due, last) is paid


class TestSpendingAlerts:
    async def _spend(self, session, user, category, when, amount, goal_id=None):
        session.add(Transaction(
            id=uuid4(), user_id=user.id, amount=Decimal(amount), type=TransactionType.EXPENSE,
            wallet_type=TransactionWalletType.LIFE, category_id=category.id,
            transaction_date=when, description="x", goal_id=goal_id))

    async def _history(self, session, user, category, per_month="3000"):
        for m in (7, 8, 9):
            await self._spend(session, user, category, date(2026, m, 10), per_month)

    async def test_alert_when_over_average(self, async_session, test_user, test_category):
        await self._history(async_session, test_user, test_category)  # avg 3000
        await self._spend(async_session, test_user, test_category, date(2026, 10, 5), "4500")
        await async_session.commit()
        assert await generate_spending_alerts(async_session, reference_date=TODAY) == 1
        (n,) = await notes(async_session)
        assert n.data["month"] == "2026-10" and n.data["pct_over"] == 50
        assert n.related_entity_type == "spending_alert"

    async def test_what_a_goal_saved_for_is_no_alert(self, async_session, test_user, test_category):
        """Paid from a goal, it was saved for: neither this month's spending nor a later month's usual."""
        goal = uuid4()
        await self._history(async_session, test_user, test_category)
        await self._spend(async_session, test_user, test_category, date(2026, 9, 20), "30000", goal)
        await self._spend(async_session, test_user, test_category, date(2026, 10, 5), "2000")
        await self._spend(async_session, test_user, test_category, date(2026, 10, 6), "50000", goal)
        await async_session.commit()
        assert await generate_spending_alerts(async_session, reference_date=TODAY) == 0

        await self._spend(async_session, test_user, test_category, date(2026, 10, 7), "2500")
        await async_session.commit()
        assert await generate_spending_alerts(async_session, reference_date=TODAY) == 1
        (n,) = await notes(async_session)
        assert n.data["avg"] == "3000" and n.data["spent"] == "4500.00"

    async def test_no_alert_when_under_average(self, async_session, test_user, test_category):
        await self._history(async_session, test_user, test_category)
        await self._spend(async_session, test_user, test_category, date(2026, 10, 5), "100")
        await async_session.commit()
        assert await generate_spending_alerts(async_session, reference_date=TODAY) == 0

    async def test_no_history_means_no_baseline_and_no_alert(self, async_session, test_user, test_category):
        await self._spend(async_session, test_user, test_category, date(2026, 10, 5), "99999")
        await async_session.commit()
        assert await generate_spending_alerts(async_session, reference_date=TODAY) == 0

    async def test_a_newer_ledger_is_averaged_over_its_own_months(self, async_session, test_user, test_category):
        # Started in August: September is the only full month, so usual is 3000, not a third of it.
        await self._spend(async_session, test_user, test_category, date(2026, 8, 28), "300")
        await self._spend(async_session, test_user, test_category, date(2026, 9, 10), "3000")
        await self._spend(async_session, test_user, test_category, date(2026, 10, 5), "2500")
        await async_session.commit()
        assert await generate_spending_alerts(async_session, reference_date=TODAY) == 0

        await self._spend(async_session, test_user, test_category, date(2026, 10, 6), "2000")
        await async_session.commit()
        assert await generate_spending_alerts(async_session, reference_date=TODAY) == 1
        (n,) = await notes(async_session)
        assert n.data["avg"] == "3000" and n.data["pct_over"] == 50

    async def test_the_month_spending_starts_in_is_no_baseline(self, async_session, test_user, test_category):
        await self._spend(async_session, test_user, test_category, date(2026, 9, 28), "300")
        await self._spend(async_session, test_user, test_category, date(2026, 10, 5), "3000")
        await async_session.commit()
        assert await generate_spending_alerts(async_session, reference_date=TODAY) == 0

    async def test_a_month_without_spending_still_counts(self, async_session, test_user, test_category):
        # Recording since spring, nothing in August: the average stays over three months.
        for when, amount in ((date(2026, 4, 3), "3000"), (date(2026, 7, 10), "3000"), (date(2026, 9, 10), "3000")):
            await self._spend(async_session, test_user, test_category, when, amount)
        await self._spend(async_session, test_user, test_category, date(2026, 10, 5), "2500")
        await async_session.commit()
        assert await generate_spending_alerts(async_session, reference_date=TODAY) == 1
        (n,) = await notes(async_session)
        assert n.data["avg"] == "2000"

    async def test_once_per_month(self, async_session, test_user, test_category):
        await self._history(async_session, test_user, test_category)
        await self._spend(async_session, test_user, test_category, date(2026, 10, 5), "4500")
        await async_session.commit()
        assert await generate_spending_alerts(async_session, reference_date=TODAY) == 1
        assert await generate_spending_alerts(async_session, reference_date=TODAY) == 0

    async def test_threshold_is_a_multiple_of_the_average(self, async_session, test_user, test_category):
        await self._history(async_session, test_user, test_category)
        await self._spend(async_session, test_user, test_category, date(2026, 10, 5), "4500")
        await async_session.commit()
        assert await generate_spending_alerts(async_session, reference_date=TODAY, threshold=Decimal("2")) == 0


class TestSettingsSwitches:
    """The Settings notification switches silence the producers they name."""

    async def _prefs(self, session, user, **switches):
        from app.modules.notifications.models import NotificationPreference
        session.add(NotificationPreference(id=uuid4(), user_id=user.id, **switches))
        await session.commit()

    async def test_payment_reminders_follow_the_spending_and_bills_switch(self, async_session, test_user):
        await self._prefs(async_session, test_user, transaction_alerts=False)
        async_session.add(loan(test_user, due_day=15))
        await async_session.commit()
        assert await generate_payment_due_reminders(async_session, reference_date=TODAY) == 0
        assert await notes(async_session) == []

    async def test_the_other_switch_leaves_payment_reminders_on(self, async_session, test_user):
        await self._prefs(async_session, test_user, achievement_notifications=False)
        async_session.add(loan(test_user, due_day=15))
        await async_session.commit()
        assert await generate_payment_due_reminders(async_session, reference_date=TODAY) == 1

    async def test_goal_and_achievement_alerts_follow_their_switch(self, async_session, test_user):
        from app.modules.notifications.services import create_notification
        await self._prefs(async_session, test_user, achievement_notifications=False)
        muted = await create_notification(
            async_session, user_id=test_user.id, type=NotificationType.ACHIEVEMENT_UNLOCKED,
            title="t", message="m")
        assert muted is None and await notes(async_session) == []

    async def test_in_app_off_silences_everything(self, async_session, test_user):
        from app.modules.notifications.services import create_notification
        await self._prefs(async_session, test_user, in_app_enabled=False)
        for kind in (NotificationType.ACHIEVEMENT_UNLOCKED, NotificationType.PAYMENT_DUE,
                     NotificationType.TRANSACTION_REMINDER):
            assert await create_notification(
                async_session, user_id=test_user.id, type=kind, title="t", message="m") is None

    async def test_no_preferences_row_means_everything_on(self, async_session, test_user):
        from app.modules.notifications.services import create_notification
        n = await create_notification(
            async_session, user_id=test_user.id, type=NotificationType.ACHIEVEMENT_UNLOCKED,
            title="t", message="m")
        assert n is not None


async def test_a_racing_first_save_updates_instead_of_failing(async_session, test_user):
    """Settings saves each switch on its own; two first saves both see no row."""
    from app.modules.notifications.models import NotificationPreference
    from app.modules.notifications.services import NotificationService

    svc = NotificationService(async_session)
    # The other request's insert lands between this one's read and its insert.
    real_get = svc.pref_repo.get_by_user
    calls = {"n": 0}

    async def racing_get(user_id):
        calls["n"] += 1
        if calls["n"] == 1:
            async_session.add(NotificationPreference(id=uuid4(), user_id=user_id, achievement_notifications=False))
            await async_session.flush()
            return None  # what this request saw before the other insert
        return await real_get(user_id)

    svc.pref_repo.get_by_user = racing_get
    pref = await svc.update_preferences(test_user.id, {"transaction_alerts": False})
    assert pref.transaction_alerts is False and pref.achievement_notifications is False
