"""
"Split this": splitting an expense already in the payer's ledger.

That row becomes the payer's share row, so it is never deleted: it stays whole
while the partner decides, shrinks to the payer's share on accept, and comes back
whole and unlinked if the split is withdrawn, declined or cancelled.
"""

import uuid
from datetime import date
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.modules.notifications.models import Notification
from app.modules.peers.models import PeerSplit
from app.modules.peers.schemas import SplitAmend, SplitFromTransaction
from app.core.exceptions import BusinessLogicException
from app.modules.peers.service import PeerService
from app.modules.transactions.models import (
    Transaction, TransactionStatus, TransactionType, TransactionWalletType,
)
from app.modules.transactions.repositories import TransactionRepository
from test_peer_splits import _bill, _rows, couple  # noqa: F401  (fixture)

pytestmark = [pytest.mark.asyncio, pytest.mark.database]


async def _expense(session, c, *, user="alice", amount="1000", **extra):
    row = await TransactionRepository(session).create({
        "type": extra.pop("type", TransactionType.EXPENSE),
        "wallet_type": extra.pop("wallet_type", TransactionWalletType.LIFE),
        "amount": Decimal(amount), "currency": "TWD", "description": "Groceries",
        "transaction_date": date(2026, 11, 5),
        "category_id": extra.pop("category_id", c["food"].id), **extra,
    }, str(c[user].id))
    return row.id


def _body(c, txn_id, **kw):
    return SplitFromTransaction(transaction_id=txn_id, connection_id=c["conn"].id, **kw)


async def _row(session, txn_id):
    return await session.get(Transaction, txn_id, populate_existing=True)


async def test_the_expense_becomes_the_payers_share(async_session, couple):
    c = couple
    txn_id = await _expense(async_session, c)
    out = await c["svc"].split_transaction(c["alice"].id, _body(c, txn_id))
    assert (out.status, out.total_amount, out.split_date, out.description) == (
        "proposed", 1000.0, "2026-11-05", "Groceries")
    assert out.my_transaction_id == str(txn_id)
    assert (await _row(async_session, txn_id)).amount == Decimal("1000")  # whole until they answer
    assert await _rows(async_session, c["bob"]) == []

    await c["svc"].respond(c["bob"].id, uuid.UUID(out.id), "accept", None, "life")
    assert (await _row(async_session, txn_id)).amount == Decimal("500")
    assert await _rows(async_session, c["alice"]) == [Decimal("500")]  # no second row
    assert await _rows(async_session, c["bob"]) == [Decimal("500")]


@pytest.mark.parametrize("close", ["withdraw", "decline", "cancel"])
async def test_closing_hands_the_expense_back_whole(async_session, couple, close):
    c = couple
    txn_id = await _expense(async_session, c)
    sid = uuid.UUID((await c["svc"].split_transaction(c["alice"].id, _body(c, txn_id))).id)
    if close == "withdraw":
        await c["svc"].void(c["alice"].id, sid)
    elif close == "decline":
        await c["svc"].respond(c["bob"].id, sid, "decline", None, "life")
    else:
        await c["svc"].respond(c["bob"].id, sid, "accept", None, "life")
        await c["svc"].cancel(c["alice"].id, sid)
    row = await _row(async_session, txn_id)
    assert (row.is_deleted, row.amount, row.peer_split_share_id) == (False, Decimal("1000"), None)
    assert await _rows(async_session, c["bob"]) == []


async def test_auto_accept_splits_it_at_once(async_session, couple):
    c = couple
    await c["svc"].set_prefs(c["bob"].id, c["conn"].id, "auto_accept")
    txn_id = await _expense(async_session, c, amount="900", wallet_type=TransactionWalletType.EMERGENCY)
    out = await c["svc"].split_transaction(c["alice"].id, _body(c, txn_id, method="fixed", my_amount=Decimal("600")))
    assert (out.status, out.my_share, out.partner_share) == ("active", 600.0, 300.0)
    row = await _row(async_session, txn_id)
    assert (row.amount, row.wallet_type) == (Decimal("600"), TransactionWalletType.EMERGENCY)


@pytest.mark.parametrize("extra, message", [
    ({"type": TransactionType.INCOME}, "Only an expense"),
    ({"transfer_group_id": uuid.uuid4()}, "transfer"),
    ({"loan_id": uuid.uuid4()}, "loan"),
    ({"holding_id": uuid.uuid4()}, "holding"),
    ({"status": TransactionStatus.PENDING}, "completed"),
])
async def test_rows_that_cannot_be_split(async_session, couple, extra, message):
    c = couple
    if extra.get("type") == TransactionType.INCOME:
        extra["category_id"] = c["salary"].id
    txn_id = await _expense(async_session, c, **extra)
    with pytest.raises(HTTPException) as err:
        await c["svc"].split_transaction(c["alice"].id, _body(c, txn_id))
    assert err.value.status_code == 409 and message in err.value.detail
    assert (await async_session.execute(select(PeerSplit))).scalars().all() == []


async def test_an_expense_is_split_only_once(async_session, couple):
    c = couple
    txn_id = await _expense(async_session, c)
    await c["svc"].split_transaction(c["alice"].id, _body(c, txn_id))
    with pytest.raises(HTTPException) as err:
        await c["svc"].split_transaction(c["alice"].id, _body(c, txn_id))
    assert err.value.status_code == 409


async def test_only_your_own_live_expense(async_session, couple):
    c = couple
    bobs = await _expense(async_session, c, user="bob")
    gone = await _expense(async_session, c)
    (await _row(async_session, gone)).is_deleted = True
    await async_session.commit()
    for txn_id in (bobs, gone, uuid.uuid4()):
        with pytest.raises(HTTPException) as err:
            await c["svc"].split_transaction(c["alice"].id, _body(c, txn_id))
        assert err.value.status_code == 404


async def test_a_share_larger_than_the_expense_is_refused(async_session, couple):
    c = couple
    txn_id = await _expense(async_session, c, amount="100")
    with pytest.raises(HTTPException) as err:
        await c["svc"].split_transaction(c["alice"].id, _body(c, txn_id, method="fixed", my_amount=Decimal("100.01")))
    assert err.value.status_code == 422
    assert (await _row(async_session, txn_id)).peer_split_share_id is None


async def test_split_route_resolves_over_http(authenticated_client):
    r = authenticated_client.post("/api/v1/peers/splits/from-transaction",
                                  json={"transaction_id": str(uuid.uuid4()), "connection_id": str(uuid.uuid4())})
    assert r.status_code == 404, r.text[:200]  # no such connection, not a routing miss


async def test_removing_the_partner_leaves_the_expense_whole(async_session, couple):
    c = couple
    txn_id = await _expense(async_session, c)
    await c["svc"].split_transaction(c["alice"].id, _body(c, txn_id))
    await PeerService(async_session).remove_connection(c["conn"].id, c["alice"].id)
    row = await _row(async_session, txn_id)
    assert (row.is_deleted, row.amount, row.peer_split_share_id) == (False, Decimal("1000"), None)


async def test_an_open_split_row_cannot_be_linked_to_a_loan(async_session, couple):
    from app.modules.transactions.repositories import (
        RecurringTransactionRepository, TransactionCategoryRepository,
    )
    from app.modules.transactions.schemas import TransactionUpdate
    from app.modules.transactions.services import TransactionService

    c = couple
    txn_id = await _expense(async_session, c)
    await c["svc"].split_transaction(c["alice"].id, _body(c, txn_id))
    txs = TransactionService(TransactionRepository(async_session), TransactionCategoryRepository(async_session),
                             RecurringTransactionRepository(async_session))
    alice = str(c["alice"].id)
    with pytest.raises(BusinessLogicException) as err:
        await txs.update_transaction(str(txn_id), alice, TransactionUpdate(loan_id=str(uuid.uuid4())))
    assert "loan_id" in err.value.details["fields"]
    # Resending no loan (as an edit form does) is not a change.
    await txs.update_transaction(str(txn_id), alice, TransactionUpdate(loan_id=None, description="Weekly groceries"))
    assert (await _row(async_session, txn_id)).description == "Weekly groceries"


async def test_an_open_split_row_can_leave_its_goal_but_not_move_to_one(async_session, couple):
    from app.modules.goals.reservations import goal_money
    from app.modules.goals.schemas import GoalContributionCreate, GoalCreate
    from app.modules.goals.service import GoalService
    from app.modules.transactions.repositories import (
        RecurringTransactionRepository, TransactionCategoryRepository,
    )
    from app.modules.transactions.schemas import TransactionUpdate
    from app.modules.transactions.services import TransactionService

    c = couple
    alice = c["alice"].id
    await _expense(async_session, c, amount="20000", type=TransactionType.INCOME, category_id=c["salary"].id)
    goals = GoalService(async_session)
    ids = []
    for title in ("Wedding", "House"):
        goal = await goals.create_goal(alice, GoalCreate(title=title, category="other", target_amount=Decimal("5000")))
        ids.append(goal.id)
        await goals.reserve(goal.id, alice, GoalContributionCreate(amount=Decimal("2000")))
    wedding, house = ids

    txn_id = await _expense(async_session, c, goal_id=wedding)
    sid = uuid.UUID((await c["svc"].split_transaction(alice, _body(c, txn_id))).id)
    await c["svc"].respond(c["bob"].id, sid, "accept", None, "life")
    txs = TransactionService(TransactionRepository(async_session), TransactionCategoryRepository(async_session),
                             RecurringTransactionRepository(async_session))

    async def held():
        money = await goal_money(async_session, alice)
        return [(money[g].reserved, money[g].spent) for g in (wedding, house)]

    assert await held() == [(1500, 500), (2000, 0)]
    with pytest.raises(BusinessLogicException) as err:  # cancelling later could take more than House holds
        await txs.update_transaction(str(txn_id), str(alice), TransactionUpdate(goal_id=str(house)))
    assert err.value.details["fields"] == ["goal_id"] and "leave a goal" in str(err.value)
    assert await held() == [(1500, 500), (2000, 0)]
    await txs.update_transaction(str(txn_id), str(alice), TransactionUpdate(goal_id=""))
    assert await held() == [(2000, 0), (2000, 0)]
    row = await _row(async_session, txn_id)
    assert (row.goal_id, row.amount) == (None, Decimal("500"))
    assert await _rows(async_session, c["bob"]) == [Decimal("500")]  # the partner's side did not move

    with pytest.raises(BusinessLogicException) as err:
        await txs.update_transaction(str(txn_id), str(alice), TransactionUpdate(goal_id=str(wedding)))
    assert err.value.details["fields"] == ["goal_id"]



@pytest.mark.parametrize("released, by, left, spent", [
    (0, "payer", 1000, 1000),        # the goal still holds the other half: it pays the whole bill
    (1500, "payer", 500, 0),         # released since: the bill leaves the goal, which gets its half back
    (1500, "partner asked", 500, 0),
])
async def test_cancelling_never_takes_more_than_the_goal_holds(async_session, couple, released, by, left, spent):
    from app.modules.goals.reservations import goal_money, reserved_total
    from app.modules.goals.schemas import GoalContributionCreate, GoalCreate
    from app.modules.goals.service import GoalService

    c = couple
    alice, bob = c["alice"].id, c["bob"].id
    await _expense(async_session, c, amount="20000", type=TransactionType.INCOME, category_id=c["salary"].id)
    goals = GoalService(async_session)
    goal = (await goals.create_goal(alice, GoalCreate(title="Wedding", category="other", target_amount=Decimal("5000")))).id
    await goals.reserve(goal, alice, GoalContributionCreate(amount=Decimal("2000")))
    txn_id = await _expense(async_session, c, goal_id=goal)
    sid = uuid.UUID((await c["svc"].split_transaction(alice, _body(c, txn_id))).id)
    await c["svc"].respond(bob, sid, "accept", None, "life")
    if released:
        await goals.release(goal, alice, GoalContributionCreate(amount=Decimal(released)))

    if by == "payer":
        await c["svc"].cancel(alice, sid)
    else:
        await c["svc"].request_cancel(bob, sid)
        await c["svc"].respond_amendment(alice, sid, "accept")

    money = (await goal_money(async_session, alice))[goal]
    assert (money.reserved, money.spent) == (left, spent)
    assert await reserved_total(async_session, alice) == left
    row = await _row(async_session, txn_id)
    assert (row.amount, row.goal_id) == (Decimal("1000"), goal if spent else None)
    told = (await async_session.execute(select(Notification.user_id, Notification.message)
                                        .where(Notification.title == "No longer paid from its goal"))).all()
    assert told == ([] if spent else [(alice, '"Groceries" is no longer paid from its goal, which holds too little for it now.')])


async def test_a_cancelled_goal_and_a_moved_rate_keep_the_bill_on_its_goal(async_session, couple, monkeypatch):
    from app.modules.goals.models import Goal, GoalStatus

    c = couple
    svc, session = c["svc"], async_session
    goal = Goal(id=uuid.uuid4(), user_id=c["alice"].id, title="Trip", category="other", target_amount=Decimal("5000"),
                status=GoalStatus.CANCELLED)
    session.add(goal)
    await session.commit()
    row = Transaction(user_id=c["alice"].id, goal_id=goal.id, amount=Decimal("50"), currency="USD")
    assert await svc._goal_covers(row, Decimal("100"))

    goal.status = GoalStatus.ACTIVE
    asked = []

    async def covers(db, user, goal_id, need, *, already, **_):
        asked.append((need, already))

    async def rates(*_):
        return {"USD": Decimal("32")}
    monkeypatch.setattr("app.modules.goals.reservations.assert_goal_can_cover", covers)
    monkeypatch.setattr("app.utils.fx_sql.twd_rates_for", rates)
    assert await svc._goal_covers(row, Decimal("100"))
    assert asked == [(Decimal("3040"), Decimal("1600"))]


async def test_a_change_to_a_zero_share_keeps_your_expense_at_zero(async_session, couple):
    """Bob takes all of it: Alice's expense stays, at 0, not deleted."""
    from app.modules.peers.schemas import SplitAmend

    c = couple
    txn_id = await _expense(async_session, c)
    sid = uuid.UUID((await c["svc"].split_transaction(c["alice"].id, _body(c, txn_id))).id)
    await c["svc"].respond(c["bob"].id, sid, "accept", None, "life")
    await c["svc"].propose_amendment(c["bob"].id, sid, SplitAmend(  # Bob: "I'll take all of it"
        total_amount=Decimal("1000"), method="fixed", my_amount=Decimal("1000")))
    await c["svc"].respond_amendment(c["alice"].id, sid, "accept")
    row = await _row(async_session, txn_id)
    assert (row.is_deleted, row.amount) == (False, Decimal("0"))
    assert await _rows(async_session, c["bob"]) == [Decimal("1000")]


async def test_an_unanswered_split_of_an_expense_keeps_its_total(async_session, couple):
    c = couple
    txn_id = await _expense(async_session, c)
    sid = uuid.UUID((await c["svc"].split_transaction(c["alice"].id, _body(c, txn_id))).id)
    with pytest.raises(HTTPException) as err:
        await c["svc"].propose_amendment(c["alice"].id, sid, SplitAmend(total_amount=Decimal("900")))
    assert err.value.status_code == 422
    # The division can change; the expense stays whole until Bob answers.
    await c["svc"].propose_amendment(c["alice"].id, sid, SplitAmend(
        total_amount=Decimal("1000"), method="fixed", my_amount=Decimal("700")))
    assert (await _row(async_session, txn_id)).amount == Decimal("1000")
    await c["svc"].void(c["alice"].id, sid)
    row = await _row(async_session, txn_id)
    assert (row.amount, row.peer_split_share_id, row.description) == (Decimal("1000"), None, "Groceries")


async def test_paying_it_all_for_the_partner_keeps_the_expense_at_zero(async_session, couple):
    """A 0 share: Alice paid it for Bob. Her expense stays, at 0 while the split
    is open, as the record of the payment; Bob owes all of it."""
    c = couple
    txn_id = await _expense(async_session, c)
    sid = uuid.UUID((await c["svc"].split_transaction(
        c["alice"].id, _body(c, txn_id, method="fixed", my_amount=Decimal("0")))).id)
    assert (await _row(async_session, txn_id)).amount == Decimal("1000")  # whole until Bob answers

    await c["svc"].respond(c["bob"].id, sid, "accept", None, "life")
    row = await _row(async_session, txn_id)
    assert (row.amount, row.is_deleted, row.peer_split_share_id is not None) == (Decimal("0"), False, True)
    assert await _rows(async_session, c["bob"]) == [Decimal("1000")]
    owed = {b.partner_name: {x.currency: x.net for x in b.balances} for b in await c["svc"].balances(c["alice"].id)}
    assert owed["bob"] == {"TWD": 1000}

    await c["svc"].cancel(c["alice"].id, sid)  # taken back: the expense is whole again
    row = await _row(async_session, txn_id)
    assert (row.amount, row.peer_split_share_id, row.is_deleted) == (Decimal("1000"), None, False)
    assert await _rows(async_session, c["bob"]) == []


async def test_a_zero_share_row_reads_through_the_api_schema(async_session, couple):
    from app.modules.transactions.schemas import TransactionResponse

    c = couple
    txn_id = await _expense(async_session, c)
    sid = uuid.UUID((await c["svc"].split_transaction(
        c["alice"].id, _body(c, txn_id, method="fixed", my_amount=Decimal("0")))).id)
    await c["svc"].respond(c["bob"].id, sid, "accept", None, "life")
    row = await _row(async_session, txn_id)
    assert TransactionResponse.model_validate(row, from_attributes=True).amount == Decimal("0")


async def test_removing_the_partner_keeps_the_zero_row_until_the_split_closes(async_session, couple):
    """Bob still owes the whole bill, so Alice's 0 row stays with the open split;
    cancelling it then brings back the whole bill rather than losing the payment."""
    c = couple
    txn_id = await _expense(async_session, c)
    sid = uuid.UUID((await c["svc"].split_transaction(
        c["alice"].id, _body(c, txn_id, method="fixed", my_amount=Decimal("0")))).id)
    await c["svc"].respond(c["bob"].id, sid, "accept", None, "life")
    await PeerService(async_session).remove_connection(c["conn"].id, c["alice"].id)
    row = await _row(async_session, txn_id)
    assert (row.is_deleted, row.amount) == (False, Decimal("0"))
    assert row.peer_split_share_id is not None
    assert await _rows(async_session, c["bob"]) == [Decimal("1000")]

    await c["svc"].cancel(c["alice"].id, sid)
    row = await _row(async_session, txn_id)
    assert (row.amount, row.peer_split_share_id) == (Decimal("1000"), None)
    assert await _rows(async_session, c["bob"]) == [Decimal("1000")]  # his own expense now


async def test_a_zero_row_takes_edits_that_resend_its_amount_but_not_a_new_zero(async_session, couple):
    from app.core.exceptions import ValidationException
    from app.modules.transactions.repositories import (
        RecurringTransactionRepository, TransactionCategoryRepository,
    )
    from app.modules.transactions.schemas import TransactionUpdate
    from app.modules.transactions.services import TransactionService

    c = couple
    txn_id = await _expense(async_session, c)
    sid = uuid.UUID((await c["svc"].split_transaction(
        c["alice"].id, _body(c, txn_id, method="fixed", my_amount=Decimal("0")))).id)
    await c["svc"].respond(c["bob"].id, sid, "accept", None, "life")
    svc = TransactionService(TransactionRepository(async_session), TransactionCategoryRepository(async_session),
                             RecurringTransactionRepository(async_session))
    await svc.update_transaction(str(txn_id), str(c["alice"].id),
                                 TransactionUpdate(amount=Decimal("0"), description="Dinner for Bob"))
    assert (await _row(async_session, txn_id)).description == "Dinner for Bob"

    other = await _expense(async_session, c, amount="300")
    with pytest.raises(ValidationException):
        await svc.update_transaction(str(other), str(c["alice"].id), TransactionUpdate(amount=Decimal("0")))


async def test_a_payer_accepting_a_zero_share_gets_the_record_too(async_session, couple):
    """Bob records that Alice paid it all for him; Alice accepts."""
    c = couple
    sid = uuid.UUID((await c["svc"].create_split(c["bob"].id, _bill(
        c, payer="partner", method="fixed", my_amount=Decimal("1000")))).id)
    await c["svc"].respond(c["alice"].id, sid, "accept", None, "life")
    assert await _rows(async_session, c["alice"]) == [Decimal("0")]
    assert await _rows(async_session, c["bob"]) == [Decimal("1000")]
