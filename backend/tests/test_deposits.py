"""Fixed deposits with a maturity day (transactions/deposits.py).

Promise:
  * a transfer into Emergency may carry the day it matures, and is listed until it
    comes back; renewing it moves the day and no money;
  * one that comes back returns to the goal it was for, its interest is income in
    Life, and a second tap brings nothing back twice;
  * the user is told once per maturity day.

Harm when broken: a deposit forgotten past its day, or its money in Life twice.
"""

from datetime import date
from decimal import Decimal

import pytest

from app.modules.transactions.deposits import generate_deposit_reminders
from tests.test_goal_portfolio_journey import _num, _ok, api  # noqa: F401  fixture
from tests.test_goal_reservations import api_user  # noqa: F401  fixture
from tests.test_transfer_goal import _body, _state, books  # noqa: F401  fixture
from tests.test_wallet_goal_sequences import override_get_async_session  # noqa: F401  fixture

D = Decimal
pytestmark = pytest.mark.api
T = "/api/v1/transactions"


def _deposit(api, amount=50000, goal=None, matures="2027-01-05"):  # noqa: F811
    return _ok(api.post(f"{T}/transfer", json=_body(amount, goal, matures_on=matures, notes="Bank A")))["items"][0]["item"]["id"]


def _open(api):  # noqa: F811
    return [(d["id"], d["matures_on"]) for d in _ok(api.get(f"{T}/deposits"))]


def test_a_deposit_comes_back_to_its_goal_with_interest(books):  # noqa: F811
    api, goal = books.api, books.goal_id  # noqa: F811
    later, first = _deposit(api, 1000, matures="2027-03-01"), _deposit(api, 20000, goal)
    assert _open(api) == [(first, "2027-01-05"), (later, "2027-03-01")]
    free = books.cash()[1]

    back = f"{T}/deposits/{first}/return"
    _ok(api.post(back, json={"transaction_date": "2027-01-06", "interest": "350.50"}))
    assert books.wallets() == (D("199350.5"), D(0), D(1000))
    assert books.cash()[1] == free + D("350.5")          # the interest is the user's to spend
    assert _state(books)[1:] == (30000, 0, 30000)
    assert _open(api) == [(later, "2027-03-01")]
    # A second tap, or another phone, finds it settled.
    assert api.post(back, json={}).status_code == 422
    assert books.wallets()[2] == D(1000)


def test_renewing_moves_the_day_and_nothing_else(books):  # noqa: F811
    api = books.api  # noqa: F811
    deposit = _deposit(api)
    before = books.wallets(), _state(books)
    renew = f"{T}/deposits/{deposit}/renew"
    assert api.post(renew, json={"matures_on": "2027-01-05"}).status_code == 422   # not later
    _ok(api.post(renew, json={"matures_on": "2028-01-05"}))
    assert _open(api) == [(deposit, "2028-01-05")] and (books.wallets(), _state(books)) == before


def test_the_day_follows_edits_of_the_transfer(books):  # noqa: F811
    api = books.api  # noqa: F811
    deposit = _deposit(api)
    put = f"{T}/transfer/{deposit}"
    _ok(api.put(put, json=_body(60000)))                                     # says nothing of it: kept
    assert _ok(api.get(put))["matures_on"] == "2027-01-05"
    assert api.put(put, json=_body(60000, matures_on="2026-01-05")).status_code == 400  # the day it was made
    assert api.put(put, json=_body(60000, matures_on="soon")).status_code == 400
    _ok(api.put(put, json=_body(60000, matures_on="")))
    assert _open(api) == []
    _ok(api.put(put, json=_body(60000, matures_on="2027-02-01")))            # named on an old transfer
    assert _open(api) == [(deposit, "2027-02-01")]
    _ok(api.put(put, json=_body(60000, back=True)))                          # turned round: no deposit
    assert _open(api) == []


def test_a_deleted_or_strangers_deposit_is_not_open(books):  # noqa: F811
    api = books.api  # noqa: F811
    deposit = _deposit(api)
    assert api.delete(f"{T}/{deposit}").status_code == 204
    assert _open(api) == []
    for path, body in (("return", {}), ("renew", {"matures_on": "2028-01-05"})):
        assert api.post(f"{T}/deposits/{deposit}/{path}", json=body).status_code == 422
        assert api.post(f"{T}/deposits/00000000-0000-0000-0000-000000000001/{path}", json=body).status_code == 422


def test_told_once_for_each_maturity_day(books, async_session):  # noqa: F811
    import asyncio

    api = books.api  # noqa: F811
    deposit = _deposit(api)
    _deposit(api, 1000, matures="2027-06-01")

    def told(day):
        async def run():
            made = await generate_deposit_reminders(async_session, reference_date=day)
            await async_session.commit()
            return made
        return asyncio.get_event_loop().run_until_complete(run())

    assert told(date(2026, 12, 28)) == 0
    assert told(date(2026, 12, 29)) == 1 and told(date(2027, 1, 5)) == 0
    _ok(api.post(f"{T}/deposits/{deposit}/renew", json={"matures_on": "2028-01-05"}))
    assert told(date(2027, 1, 10)) == 0
    assert told(date(2028, 1, 1)) == 2          # the renewed one again, and the other, long matured


def test_deleting_a_return_opens_the_deposit_again(books):  # noqa: F811
    api, goal = books.api, books.goal_id  # noqa: F811
    deposit = _deposit(api, 20000, goal)
    before = books.wallets(), _state(books)
    _ok(api.post(f"{T}/deposits/{deposit}/return", json={"transaction_date": "2027-01-05", "interest": 350}))
    rows = _ok(api.get(f"{T}/?limit=20"))["transactions"]
    back = next(r for r in rows if r["transfer_group_id"] not in (None, deposit))
    assert api.delete(f"{T}/{back['id']}").status_code == 204
    assert _open(api) == [(deposit, "2027-01-05")] and (books.wallets(), _state(books)) == before
    # Deleting only the interest leaves the return alone.
    _ok(api.post(f"{T}/deposits/{deposit}/return", json={"transaction_date": "2027-01-05", "interest": 350}))
    interest = next(r for r in _ok(api.get(f"{T}/?limit=20"))["transactions"] if r["description"] == "Interest: Bank A")
    assert api.delete(f"{T}/{interest['id']}").status_code == 204
    assert _open(api) == [] and books.wallets() == (D(200000), D(0), D(0))


def test_an_unnamed_deposit_comes_back_under_the_right_words(books):  # noqa: F811
    api = books.api  # noqa: F811
    deposit = _ok(api.post(f"{T}/transfer", json=_body(1000, matures_on="2027-01-05")))["items"][0]["item"]["id"]
    _ok(api.post(f"{T}/deposits/{deposit}/return", json={"interest": 5}))
    words = {r["description"] for r in _ok(api.get(f"{T}/?limit=20"))["transactions"] if r["transfer_group_id"] != deposit}
    assert words == {"Salary", "Transfer to Life Wallet", "Transfer from Emergency Wallet", "Deposit interest"}


def test_one_moved_back_by_hand_is_closed_without_moving_money(books):  # noqa: F811
    api = books.api  # noqa: F811
    deposit = _deposit(api)
    _ok(api.post(f"{T}/transfer", json=_body(50000, back=True)))
    before = books.wallets()
    _ok(api.post(f"{T}/deposits/{deposit}/close"))
    assert _open(api) == [] and books.wallets() == before
    assert api.post(f"{T}/deposits/{deposit}/close").status_code == 422


def test_renewing_with_interest_makes_the_deposit_and_its_goal_grow(books):  # noqa: F811
    api, goal = books.api, books.goal_id  # noqa: F811
    deposit = _deposit(api, 20000, goal, matures="2026-02-05")
    free = books.cash()[1]
    renew = f"{T}/deposits/{deposit}/renew"
    _ok(api.post(renew, json={"matures_on": "2027-02-05", "interest": "350"}))
    [(second, day)] = _open(api)
    assert second != deposit and day == "2027-02-05"
    assert books.wallets() == (D(180000), D(0), D(20350)) and books.cash()[1] == free
    assert _state(books) == (int(free), 10000, 20350, 30350)  # the interest is the goal's
    placed = _ok(api.get(f"{T}/transfer/{second}"))
    assert placed["transaction_date"] == "2026-02-05"        # the day the old one matured
    assert api.post(renew, json={"matures_on": "2028-02-05", "interest": 1}).status_code == 422
    assert api.post(f"{T}/deposits/{second}/renew", json={"matures_on": "2026-02-05", "interest": 1}).status_code == 422
    assert _open(api) == [(second, day)] and books.wallets() == (D(180000), D(0), D(20350))


def _ids(api):  # noqa: F811
    return {r["id"]: r for r in _ok(api.get(f"{T}/?limit=50"))["transactions"]}


@pytest.mark.parametrize("named", [True, False])
def test_a_renewal_with_interest_is_undone_from_its_end(books, named):  # noqa: F811
    api = books.api  # noqa: F811
    deposit = _deposit(api, 20000, books.goal_id if named else None, matures="2026-02-05")
    before = books.wallets(), _state(books)
    _ok(api.post(f"{T}/deposits/{deposit}/renew", json={"matures_on": "2027-02-05", "interest": "350"}))
    [(second, _)] = _open(api)
    renewed = books.wallets(), _state(books)
    returned = next(r for r in _ids(api).values() if r["transfer_group_id"] not in (None, deposit, second))
    # Not the old deposit, nor its return, while the new one stands on them.
    for row in (deposit, returned["id"]):
        assert api.delete(f"{T}/{row}").status_code == 400
        assert (books.wallets(), _state(books)) == renewed
    assert api.delete(f"{T}/{second}").status_code == 204
    assert _open(api) == [(deposit, "2026-02-05")] and (books.wallets(), _state(books)) == before


def test_a_renewal_that_fails_half_way_leaves_the_deposit_as_it_was(books, monkeypatch):  # noqa: F811
    from app.modules.transactions.services import TransactionService

    api = books.api  # noqa: F811
    deposit = _deposit(api, 20000, books.goal_id, matures="2026-02-05")
    before = books.wallets(), _state(books)
    write = TransactionService.create_transfer

    async def second_fails(self, *args, **kwargs):
        if kwargs.get("renewing"):
            raise ValueError("no")
        return await write(self, *args, **kwargs)

    monkeypatch.setattr(TransactionService, "create_transfer", second_fails)
    with pytest.raises(ValueError):
        api.post(f"{T}/deposits/{deposit}/renew", json={"matures_on": "2027-02-05", "interest": "350"})
    assert _open(api) == [(deposit, "2026-02-05")] and (books.wallets(), _state(books)) == before
