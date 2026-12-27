"""A transfer can name the goal its money is for (a fixed deposit, or one coming back).

Promise (goals/service.py follow_transfer):
  * a deposit made with a goal's money leaves free cash alone: it goes from the
    goal's reserve to its deposits, and a transfer back returns it;
  * what the goal had not reserved, the transfer reserves; undoing or shrinking
    the transfer gives that back;
  * a goal can be named on an old transfer, and never ends below zero;
  * other goals' deposits are not the emergency fund's.

Harm when broken: money set aside twice, so free cash reads too low, or an
emergency fund that looks full of money meant for something else.
"""

from decimal import Decimal

import pytest

from tests.test_goal_portfolio_journey import Ledger, _listed, _num, _ok, _txn, api  # noqa: F401  fixture
from tests.test_goal_reservations import api_user  # noqa: F401  fixture
from tests.test_wallet_goal_sequences import override_get_async_session  # noqa: F401  fixture

D = Decimal
pytestmark = pytest.mark.api


@pytest.fixture
def books(api):  # noqa: F811
    """200,000 in Life, 30,000 of it reserved for a goal."""
    ledger = Ledger(api)
    _txn(api)
    ledger.goal_id = _goal(api)
    _ok(api.post(f"/api/v1/goals/{ledger.goal_id}/reserve", json={"amount": 30000}))
    return ledger


def _goal(api, title="House", category="house_down_payment", target=300000):  # noqa: F811
    return _ok(api.post("/api/v1/goals/", json={
        "title": title, "category": category, "targetAmount": target, "currency": "TWD"}))["id"]


def _body(amount, goal=None, back=False, **extra):
    wallets = ("emergency", "life") if back else ("life", "emergency")
    return {"from_wallet": wallets[0], "to_wallet": wallets[1], "amount": amount,
            "transaction_date": "2026-01-05", **({} if goal is None else {"goal_id": goal}), **extra}


def _move(api, *args, **kwargs):  # noqa: F811
    return _ok(api.post("/api/v1/transactions/transfer", json=_body(*args, **kwargs)))["items"][0]["item"]["id"]


def _state(books, goal=None):
    """(free cash, reserved, parked, progress)"""
    g = _ok(books.api.get(f"/api/v1/goals/{goal or books.goal_id}"))
    return tuple(int(v) for v in (books.cash()[1], _num(g["reservedAmount"]), _num(g["parkedAmount"]),
                                  _num(g["currentAmount"])))


def test_a_deposit_keeps_the_goals_money_and_brings_it_back(books):
    api, goal = books.api, books.goal_id  # noqa: F811
    assert _state(books) == (170000, 30000, 0, 30000)
    _move(api, 20000, goal)
    assert _state(books) == (170000, 10000, 20000, 30000)
    assert books.wallets() == (D(180000), D(0), D(20000))
    cash = _ok(api.get("/api/v1/goals/life-cash"))
    assert (_num(cash["emergencyBalance"]), _num(cash["emergencyForGoals"])) == (D(20000), D(20000))
    # A deposit is not spending.
    assert _ok(api.get(f"/api/v1/goals/{goal}/spending")) == [] and books.goal()["spent"] == 0

    refused = api.post("/api/v1/transactions/transfer", json=_body(20001, goal, back=True))
    assert refused.status_code == 400 and "short" in refused.text
    _move(api, 20000, goal, back=True)
    assert _state(books) == (170000, 30000, 0, 30000)


def test_naming_a_goal_on_an_old_deposit_and_changing_ones_mind(books):
    api, goal = books.api, books.goal_id  # noqa: F811
    deposit = _move(api, 50000)                                  # nobody's in particular
    assert _state(books) == (120000, 30000, 0, 30000)
    put = f"/api/v1/transactions/transfer/{deposit}"

    # The reserve covers 30,000 of it, so that much was set aside twice; the rest joins the goal.
    _ok(api.put(put, json=_body(50000, goal)))
    assert _state(books) == (150000, 0, 50000, 50000)
    assert _ok(api.get(f"/api/v1/transactions/transfer/{deposit}"))["goal_id"] == goal
    # An edit that says nothing of the goal keeps it; a smaller deposit takes less of the user's own.
    _ok(api.put(put, json=_body(10000)))
    assert _state(books) == (160000, 30000, 10000, 40000)
    # To another goal, with nothing reserved: all of it is this transfer's.
    other = _goal(api, "Loan", "debt_payoff")
    _ok(api.put(put, json=_body(50000, other)))
    assert _state(books, other) == (120000, 0, 50000, 50000)
    assert _state(books) == (120000, 30000, 0, 30000)
    # And off again: as if it had never been named.
    _ok(api.put(put, json=_body(50000, "")))
    assert _state(books, other) == (120000, 0, 0, 0)
    assert _state(books) == (120000, 30000, 0, 30000)


def test_deleting_a_deposit_undoes_what_it_set_aside(books):
    api, goal = books.api, books.goal_id  # noqa: F811
    deposit = _move(api, 50000, goal)
    assert _state(books) == (150000, 0, 50000, 50000)
    rows = _ok(api.get(f"/api/v1/goals/{goal}/contributions"))
    own = next(r for r in rows if r["transactionId"])
    # The transfer's own reservation is changed on the transfer, and one side of it never alone.
    assert api.delete(f"/api/v1/goals/{goal}/contributions/{own['id']}").status_code == 400
    assert api.put(f"/api/v1/transactions/{deposit}", json={"goal_id": ""}).status_code == 400
    _ok(api.put(f"/api/v1/transactions/{deposit}", json={"goal_id": goal, "tags": ["bank"]}))

    back = _move(api, 50000, goal, back=True)
    assert api.delete(f"/api/v1/transactions/{deposit}").status_code == 422  # already came back
    assert api.delete(f"/api/v1/transactions/{back}").status_code == 204
    assert api.delete(f"/api/v1/transactions/{deposit}").status_code == 204
    assert _state(books) == (170000, 30000, 0, 30000)


def test_a_loan_is_repaid_from_a_matured_deposit(books):
    api = books.api  # noqa: F811
    loan = _goal(api, "Loan", "debt_payoff", 40000)
    _move(api, 40000, loan)
    assert _state(books, loan) == (130000, 0, 40000, 40000)
    _move(api, 40000, loan, back=True)
    _txn(api, type="expense", amount=40000, description="Payoff", category_name="Housing", goal_id=loan)
    assert _state(books, loan) == (130000, 0, 0, 40000)


def test_the_emergency_fund_leaves_out_other_goals_deposits(books):
    api = books.api  # noqa: F811
    fund = _goal(api, "Six months", "emergency_fund", 60000)
    _move(api, 40000, books.goal_id)
    _move(api, 40000)
    body = _listed(api, fund)
    assert _num(body["valueAmount"]) == 40000 and body["status"] == "active"
    refused = api.post("/api/v1/transactions/transfer", json=_body(1000, fund))
    assert refused.status_code == 400


def test_cancelling_a_goal_leaves_its_deposits_as_nobodys(books):
    api, goal = books.api, books.goal_id  # noqa: F811
    deposit = _move(api, 50000, goal)
    _ok(api.put(f"/api/v1/goals/{goal}", json={"status": "cancelled"}))
    assert _state(books) == (150000, 0, 0, 0)
    assert _num(_ok(api.get("/api/v1/goals/life-cash"))["emergencyForGoals"]) == 0
    assert api.post("/api/v1/transactions/transfer", json=_body(1, goal)).status_code == 400
    assert api.delete(f"/api/v1/transactions/{deposit}").status_code == 204
    assert _state(books) == (200000, 0, 0, 0)


def test_a_goal_turned_emergency_fund_follows_the_wallet_it_was_parked_in(books):
    api, goal = books.api, books.goal_id  # noqa: F811
    deposit = _move(api, 50000, goal)
    _ok(api.put(f"/api/v1/goals/{goal}", json={"category": "emergency_fund"}))
    assert _num(_listed(api, goal)["valueAmount"]) == 50000
    assert books.cash()[1] == D(150000)                          # free cash has not moved
    # Its deposit is the wallet's now, like any other: it comes back without a goal.
    _ok(api.put(f"/api/v1/transactions/transfer/{deposit}", json=_body(50000, notes="Bank")))
    _move(api, 50000, back=True)
    assert _num(_listed(api, goal)["valueAmount"]) == 0 and books.cash()[1] == D(200000)


def test_money_moved_out_without_its_goal_leaves_no_negative_fund(books):
    api = books.api  # noqa: F811
    fund = _goal(api, "Six months", "emergency_fund", 60000)
    _move(api, 30000, books.goal_id)
    _move(api, 30000, back=True)                                 # forgot to name it
    assert _num(_listed(api, fund)["valueAmount"]) == 0
    cash = _ok(api.get("/api/v1/goals/life-cash"))
    assert (_num(cash["emergencyBalance"]), _num(cash["emergencyForGoals"])) == (0, 0)


def test_a_rename_or_new_day_settles_nothing(books, monkeypatch):
    """At today's rate a foreign deposit would otherwise be worth something else after a rename."""
    from app.modules.goals.service import GoalService

    api, goal = books.api, books.goal_id  # noqa: F811
    deposit = _move(api, 50000, goal)
    before = _state(books)

    async def never(*args, **kwargs):
        raise AssertionError("settled")

    monkeypatch.setattr(GoalService, "follow_transfer", never)
    _ok(api.put(f"/api/v1/transactions/transfer/{deposit}",
                json={**_body(50000, goal, notes="Bank B"), "transaction_date": "2026-02-07"}))
    assert _state(books) == before
    own = next(r for r in _ok(api.get(f"/api/v1/goals/{goal}/contributions")) if r["transactionId"])
    assert own["contributionDate"][:10] == "2026-02-07"
