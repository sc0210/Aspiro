"""/notifications HTTP surface: auth, scoping, route order, stats, preferences, bulk actions."""

import uuid
from datetime import datetime, timedelta, timezone

import pytest

from app.modules.notifications.models import (
    Notification, NotificationPriority, NotificationStatus, NotificationType,
)
from app.modules.notifications.services import create_notification

pytestmark = [pytest.mark.asyncio, pytest.mark.database]

BASE = "/api/v1/notifications"


def note(user_id, *, status=NotificationStatus.PENDING, type_=NotificationType.SYSTEM_UPDATE,
         priority=NotificationPriority.MEDIUM, expires_at=None, title="n"):
    return Notification(id=uuid.uuid4(), user_id=user_id, type=type_, priority=priority, status=status,
                        title=title, message="body", channels=["in_app"], expires_at=expires_at)


def data_of(r, code=200):
    assert r.status_code == code, r.text[:300]
    return r.json()["data"]


@pytest.mark.parametrize("method,path", [
    ("get", "/"), ("get", "/00000000-0000-4000-8000-000000000001"), ("post", "/mark-all-read"),
    ("get", "/preferences"),
])
async def test_anonymous_callers_are_refused(client, method, path):
    assert getattr(client, method)(f"{BASE}{path}").status_code == 401


async def test_list_get_and_mark_one_read(authenticated_client, async_session, test_user):
    mine, theirs = note(test_user.id, title="mine"), note(uuid.uuid4(), title="theirs")
    async_session.add_all([mine, theirs])
    await async_session.commit()

    r = authenticated_client.get(f"{BASE}/")
    assert [n["title"] for n in data_of(r)] == ["mine"] and r.json()["meta"]["total"] == 1
    assert data_of(authenticated_client.get(f"{BASE}/{mine.id}"))["title"] == "mine"
    assert authenticated_client.get(f"{BASE}/{theirs.id}").status_code == 404

    updated = data_of(authenticated_client.patch(f"{BASE}/{mine.id}", json={"status": "read"}))
    assert updated["status"] == "read"
    assert authenticated_client.patch(f"{BASE}/{theirs.id}", json={"status": "read"}).status_code == 404
    assert authenticated_client.patch(f"{BASE}/{mine.id}", json={"status": "dismissed"}).status_code == 400


async def test_list_is_newest_first_across_pages(authenticated_client, async_session, test_user):
    # The bell loads one page. Unordered, it got the oldest rows, so past 20
    # notifications a new one never showed.
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    for i in range(25):
        n = note(test_user.id, title=f"n{i}")
        n.created_at = start + timedelta(days=i)
        async_session.add(n)
        await async_session.flush()  # one at a time: inserted oldest first
    await async_session.commit()

    first = [n["title"] for n in data_of(authenticated_client.get(f"{BASE}/"))]
    second = [n["title"] for n in data_of(authenticated_client.get(f"{BASE}/?page=2"))]
    assert first + second == [f"n{i}" for i in reversed(range(25))]
    assert len(first) == 20


async def test_a_notification_with_a_link_is_actionable(async_session, test_user):
    # The bell opens action_url only when is_actionable is set.
    common = dict(user_id=test_user.id, type=NotificationType.PAYMENT_DUE, title="t", message="m")
    linked = await create_notification(async_session, action_url="/loans", **common)
    plain = await create_notification(async_session, **common)
    assert linked.is_actionable is True and plain.is_actionable is False


async def test_read_at_alone_marks_read(authenticated_client, async_session, test_user):
    n = note(test_user.id)
    async_session.add(n)
    await async_session.commit()
    r = authenticated_client.patch(f"{BASE}/{n.id}", json={"read_at": datetime.now(timezone.utc).isoformat()})
    assert data_of(r)["status"] == "read"


async def test_mark_all_read(authenticated_client, async_session, test_user):
    async_session.add_all([note(test_user.id), note(test_user.id), note(test_user.id, status=NotificationStatus.READ)])
    await async_session.commit()
    assert data_of(authenticated_client.post(f"{BASE}/mark-all-read"))["updated"] == 2


async def test_preferences_round_trip(authenticated_client):
    r = authenticated_client.get(f"{BASE}/preferences")
    assert r.status_code == 200 and r.json()["data"] is None

    body = {"email_enabled": False, "quiet_hours_start": "22:00", "digest_frequency": "weekly"}
    saved = data_of(authenticated_client.patch(f"{BASE}/preferences", json=body))
    assert saved["email_enabled"] is False and saved["quiet_hours_start"] == "22:00"

    again = data_of(authenticated_client.get(f"{BASE}/preferences"))
    assert again["digest_frequency"] == "weekly" and again["email_enabled"] is False
    assert authenticated_client.patch(f"{BASE}/preferences", json={"quiet_hours_start": "25:00"}).status_code == 422


async def test_preferences_can_be_changed_again(authenticated_client):
    # The first PATCH creates the row; a later one updates it. The update used to 500
    # (the expired updated_at lazy-loaded during serialisation) and roll back.
    assert data_of(authenticated_client.patch(f"{BASE}/preferences", json={"transaction_alerts": False}))[
        "transaction_alerts"] is False
    r = authenticated_client.patch(f"{BASE}/preferences", json={"transaction_alerts": True})
    assert r.status_code == 200 and r.json()["data"]["transaction_alerts"] is True
    assert data_of(authenticated_client.get(f"{BASE}/preferences"))["transaction_alerts"] is True


async def test_finance_report_email_is_off_until_turned_on(authenticated_client):
    # Saving any other switch creates the row: the report must still be off.
    assert data_of(authenticated_client.patch(f"{BASE}/preferences", json={"transaction_alerts": False}))[
        "finance_report_email"] is False
    assert data_of(authenticated_client.patch(f"{BASE}/preferences", json={"finance_report_email": True}))[
        "finance_report_email"] is True
    assert data_of(authenticated_client.get(f"{BASE}/preferences"))["finance_report_email"] is True


async def test_total_counts_past_the_page(authenticated_client, async_session, test_user):
    for i in range(3):
        async_session.add(note(test_user.id, title=f"n{i}"))
    await async_session.commit()

    meta = authenticated_client.get(f"{BASE}/?limit=2").json()["meta"]
    assert meta["total"] == 3 and meta["has_next"] is True


async def test_a_failed_count_raises_instead_of_reading_as_the_page(async_session, test_user):
    # It answered with the page length, so a page of 20 read as all there is.
    from sqlalchemy.exc import OperationalError

    from app.modules.notifications.repositories import NotificationRepository

    async_session.add(note(test_user.id))
    await async_session.flush()
    repo = NotificationRepository(async_session)
    real_execute, calls = async_session.execute, []

    async def count_fails(stmt, *args, **kwargs):
        calls.append(stmt)
        if len(calls) == 2:  # the page, then the count
            raise OperationalError("SELECT count(*)", {}, Exception("connection lost"))
        return await real_execute(stmt, *args, **kwargs)

    async_session.execute = count_fails
    with pytest.raises(OperationalError):
        await repo.list_for_user(test_user.id)
