"""Random orders of everything that moves money between wallets, holdings and goals.

The other goal and wallet tests each follow one path a person thought of. This one
picks the path: any step, in any order, through the HTTP API. After every step:

  * each wallet, and the free cash, moved by exactly what the step says, and a
    refused step moved nothing (and was refused, not a server error);
  * Life available = Life - what the open goals hold;
  * an open goal's progress equals its money (reserved + parked + spent +
    invested), as every lot here sits at its cost, and none of it is below zero.

Harm when broken: money counted twice, lost, or shown as free while a goal needs it.
A failure prints the steps that led to it; run one again with -k "[seed]".
"""

import random
from decimal import Decimal

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker

from tests.test_goal_portfolio_journey import _num, _ok, api  # noqa: F401  fixture
from tests.test_goal_reservations import api_user  # noqa: F401  fixture

D = Decimal
pytestmark = [pytest.mark.api, pytest.mark.slow]

# One price per symbol, so a lot's value never depends on which lot a sale drew.
PRICES = {"0050": 100, "006208": 40, "CASH-TWD": 1}
DAY = "2026-03-02T04:00:00Z"
STEPS = 45


@pytest.fixture
def override_get_async_session(async_session):
    """A session per request that rolls a refused one back, as get_db does."""
    maker = async_sessionmaker(async_session.bind, expire_on_commit=False, autoflush=False)

    async def per_request():
        async with maker() as session:
            try:
                yield session
                await session.commit()
            except Exception:
                await session.rollback()
                raise

    return per_request


class World:
    def __init__(self, api, rng):  # noqa: F811
        self.api, self.rng, self.log = api, rng, []
        self.lots, self.expenses, self.transfers = {}, {}, {}
        self.goals = []
        self.linked = set()

    def call(self, method, path, **body):
        return self.api.request(method, f"/api/v1{path}", json=body or None)

    def read(self):
        s = _ok(self.api.get("/api/v1/dashboard/stats"))
        c = _ok(self.api.get("/api/v1/goals/life-cash"))
        goals = {g["id"]: g for g in _ok(self.api.get("/api/v1/goals/"))}
        return {
            "life": _num(s["life_wallet"]), "portfolio": _num(s["portfolio_wallet"]),
            "emergency": _num(s["emergency_wallet"]), "available": _num(c["available"]),
            "progress": {i: _num(g["currentAmount"]) for i, g in goals.items()},
        }, goals

    def held(self, goal):
        """What a goal has reserved in Life."""
        return _num(_ok(self.api.get(f"/api/v1/goals/{goal}"))["reservedAmount"]) if goal else D(0)

    def lot(self, want=lambda lot: True):
        ids = [i for i, lot in self.lots.items() if lot["qty"] > 0 and want(lot)]
        return self.rng.choice(ids) if ids else None


# Each step returns (response, {figure: change}, goal progress {goal: change}, on success).
def income(w):
    a = w.rng.choice([500, 3000, 20000])
    return w.call("POST", "/transactions/", type="income", wallet_type="life", amount=a, currency="TWD",
                  description=f"Pay {len(w.log)}", transaction_date="2026-01-02",
                  category_name="Salary"), {"life": a, "available": a}, {}, None


def expense(w):
    a, goal = w.rng.choice([200, 1500, 9000]), w.rng.choice([None, *w.goals])
    extra = {"goal_id": goal} if goal else {}
    r = w.call("POST", "/transactions/", type="expense", wallet_type="life", amount=a, currency="TWD",
               description=f"Cost {len(w.log)}", transaction_date="2026-03-05", category_name="Housing", **extra)

    def done(body):
        row = body.get("transaction", body)
        w.expenses[row["id"]] = {"amount": a, "goal": goal}
    return r, {"life": -a, "available": 0 if goal else -a}, {}, done


def edit_expense(w):
    if not w.expenses:
        return None
    i = w.rng.choice(list(w.expenses))
    row, a = w.expenses[i], w.rng.choice([100, 1500, 12000])
    d = row["amount"] - a
    return (w.call("PUT", f"/transactions/{i}", amount=a), {"life": d, "available": 0 if row["goal"] else d}, {},
            lambda _: row.update(amount=a))


def move_expense(w):
    """Pay an existing expense from another goal, or from none."""
    if not w.expenses:
        return None
    i, goal = w.rng.choice(list(w.expenses)), w.rng.choice([None, *w.goals])
    row = w.expenses[i]
    d = row["amount"] * (bool(goal) - bool(row["goal"]))
    return w.call("PUT", f"/transactions/{i}", goal_id=goal or ""), {"available": d}, {}, lambda _: row.update(goal=goal)


def delete_expense(w):
    if not w.expenses:
        return None
    i = w.rng.choice(list(w.expenses))
    row = w.expenses[i]
    return (w.call("DELETE", f"/transactions/{i}"),
            {"life": row["amount"], "available": 0 if row["goal"] else row["amount"]}, {},
            lambda _: w.expenses.pop(i))


def _moved(w, move, sign=1):
    """What a transfer does to the figures: its goal's money leaves free cash only for what the goal lacked."""
    a, out, goal = move["amount"], move["out"], move["goal"]
    d = sign * (-a if out else a)
    return {"life": d, "emergency": -d, "available": 0 if goal else d}


def _transfer_body(move):
    wallets = ("life", "emergency") if move["out"] else ("emergency", "life")
    return {"from_wallet": wallets[0], "to_wallet": wallets[1], "amount": move["amount"],
            "transaction_date": "2026-01-03", "goal_id": move["goal"] or ""}


def transfer(w):
    move = {"amount": w.rng.choice([1000, 8000]), "out": w.rng.random() < 0.6, "goal": w.rng.choice([None, *w.goals])}
    reserved = w.held(move["goal"])
    moves = _moved(w, move)
    # A deposit bigger than what its goal had reserved sets the rest aside itself.
    extra = max(0, move["amount"] - reserved) if move["goal"] and move["out"] else 0
    moves["available"] -= extra

    def done(body):
        w.transfers[body["items"][0]["item"]["id"]] = move
    return (w.call("POST", "/transactions/transfer", **_transfer_body(move)), moves,
            {move["goal"]: extra} if extra else {}, done)


def edit_transfer(w):
    """Any change to a transfer. The free cash and progress follow the invariants; the wallets are exact."""
    if not w.transfers:
        return None
    i = w.rng.choice(list(w.transfers))
    old = w.transfers[i]
    new = {**old, w.rng.choice(["amount", "out", "goal"]): None}
    new = {"amount": new["amount"] or w.rng.choice([1000, 3000, 9000]),
           "out": (not old["out"]) if new["out"] is None else new["out"],
           "goal": new["goal"] if new["goal"] or not old["goal"] else w.rng.choice([None, *w.goals])}
    if not old["goal"] and w.goals and w.rng.random() < 0.5:
        new["goal"] = w.rng.choice(w.goals)
    back, on = _moved(w, old, -1), _moved(w, new)
    return (w.call("PUT", f"/transactions/transfer/{i}", **_transfer_body(new)),
            {k: back[k] + on[k] for k in ("life", "emergency")} | {"available": None},
            {old["goal"]: None, new["goal"]: None}, lambda _: old.update(new))


def delete_transfer(w):
    if not w.transfers:
        return None
    i = w.rng.choice(list(w.transfers))
    old = w.transfers[i]
    moves = _moved(w, old, -1)
    return (w.call("DELETE", f"/transactions/{i}"), moves | ({"available": None} if old["goal"] else {}),
            {old["goal"]: None}, lambda _: w.transfers.pop(i))


def new_goal(w):
    if len(w.goals) >= 3:
        return None
    return (w.call("POST", "/goals/", title=f"Goal {len(w.log)}", category="house_down_payment",
                   targetAmount=w.rng.choice([5000, 900000]), currency="TWD"), {}, {},
            lambda body: w.goals.append(body["id"]))


def reserve(w):
    if not w.goals:
        return None
    goal, a, sign = w.rng.choice(w.goals), w.rng.choice([1000, 6000, 30000]), w.rng.choice([1, 1, -1])
    return (w.call("POST", f"/goals/{goal}/{'reserve' if sign > 0 else 'release'}", amount=a),
            {"available": -sign * a}, {goal: sign * a}, None)


def buy(w):
    symbol = w.rng.choice(list(PRICES))
    goal = w.rng.choice([None, *w.goals])
    cash = symbol == "CASH-TWD"
    # A fixed deposit of the user's own lives in Emergency; a goal's in either.
    wallet = w.rng.choice(["emergency", "portfolio"] if goal else ["emergency"]) if cash else "portfolio"
    qty = w.rng.choice([500, 4000]) if cash else w.rng.choice([5, 40])
    cost = qty * PRICES[symbol]

    def done(body):
        lot = w.lots.setdefault(body["id"], {"symbol": symbol, "goal": goal, "wallet": wallet, "qty": 0, "buys": []})
        lot["qty"] += qty
        lot["buys"].append((goal, cost))
    # The transactions page adds a buy to the lot it matches; the portfolio page opens a new one.
    merge = w.rng.choice(["", "?aggregate=true"])
    extra = {"goalId": goal} if goal else {}
    return (w.call("POST", f"/portfolio/holdings{merge}", symbol=symbol, name=symbol, type="cash" if cash else "etf",
                   exchange="TWSE", currency="TWD", market="TW", quantity=qty, averageCost=PRICES[symbol],
                   purchaseDate="2026-01-05T04:00:00Z", wallet_type=wallet, **extra),
            {"life": -cost, wallet: cost, "available": 0 if goal else -cost}, {}, done)


def sell(w):
    i = w.lot()
    if i is None:
        return None
    lot = w.lots[i]
    price = D(PRICES[lot["symbol"]]) * w.rng.choice([D("0.9"), D(1), D("1.02")])
    same = [x for x in w.lots.values() if (x["symbol"], x["goal"], x["wallet"]) == (lot["symbol"], lot["goal"], lot["wallet"])]
    qty = w.rng.choice([1, lot["qty"], sum(x["qty"] for x in same)])
    got, cost = qty * price, qty * PRICES[lot["symbol"]]

    def done(_):
        for x in _ok(w.api.get("/api/v1/portfolio/holdings?size=100"))["items"]:
            if x["id"] in w.lots:
                known = w.lots[x["id"]]
                known["qty"] = int(D(str(x["quantity"])))
                known["seen"] = len(w.log)
        for x in same:
            if x.pop("seen", None) is None:
                x["qty"] = 0
        for x in w.lots.values():
            x.pop("seen", None)
    return (w.call("POST", f"/portfolio/holdings/{i}/sell", quantity=qty, price=str(price), transaction_date=DAY),
            {"life": got, lot["wallet"]: -cost, "available": 0 if lot["goal"] else got},
            {lot["goal"]: got - cost} if lot["goal"] else {}, done)


def resize(w):
    # A lot of several buys keeps its ledger rows as entered (update_holding), so it is left out.
    i = w.lot(lambda lot: len(lot["buys"]) == 1)
    if i is None:
        return None
    lot, qty = w.lots[i], w.rng.choice([0, 3, 60, 2500])
    d = (qty - lot["qty"]) * PRICES[lot["symbol"]]
    paid_by_goal = lot["buys"][0][0]
    return (w.call("PUT", f"/portfolio/holdings/{i}", quantity=qty),
            {"life": -d, lot["wallet"]: d, "available": 0 if paid_by_goal else -d},
            {lot["goal"]: d} if i in w.linked else {}, lambda _: lot.update(qty=qty, buys=[(paid_by_goal, qty * PRICES[lot["symbol"]])]))


def remove(w):
    i = w.lot()
    if i is None:
        return None
    lot = w.lots[i]
    cost = lot["qty"] * PRICES[lot["symbol"]]
    own = sum(paid for goal, paid in lot["buys"] if goal is None)  # comes back as free cash

    def done(_):
        w.lots.pop(i)
        w.linked.discard(i)
    return (w.call("DELETE", f"/portfolio/holdings/{i}"),
            {"life": cost, lot["wallet"]: -cost, "available": own},
            {lot["goal"]: -own} if i in w.linked else {}, done)


def link(w):
    i = w.lot(lambda lot: lot["goal"] is None)
    if i is None or not w.goals:
        return None
    lot, goal = w.lots[i], w.rng.choice(w.goals)

    def done(_):
        lot["goal"] = goal
        w.linked.add(i)
    return (w.call("POST", f"/goals/{goal}/holdings/{i}"), {},
            {goal: lot["qty"] * PRICES[lot["symbol"]]}, done)


def unlink(w):
    i = w.lot(lambda lot: lot["goal"] is not None)
    if i is None:
        return None
    lot = w.lots[i]
    goal = lot["goal"]

    def done(_):
        lot["goal"] = None
        w.linked.discard(i)
    return (w.call("DELETE", f"/goals/{goal}/holdings/{i}"), {},
            {goal: -lot["qty"] * PRICES[lot["symbol"]]}, done)


def park(w):
    """Move a fixed deposit between Emergency and Portfolio."""
    i = w.lot(lambda lot: lot["symbol"] == "CASH-TWD")
    if i is None:
        return None
    lot = w.lots[i]
    to = "portfolio" if lot["wallet"] == "emergency" else "emergency"
    return (w.call("PUT", f"/portfolio/holdings/{i}", wallet_type=to), {lot["wallet"]: -lot["qty"], to: lot["qty"]}, {},
            lambda _: lot.update(wallet=to))


def close_goal(w):
    """Cancel or delete a goal: what it holds in cash is free again."""
    if not w.goals or w.rng.random() < 0.6:
        return None
    goal = w.rng.choice(w.goals)
    held = w.held(goal)

    def done(_):
        w.goals.remove(goal)
        # Its lots and expenses stay on the books; the later steps leave them alone.
        w.lots = {i: lot for i, lot in w.lots.items() if lot["goal"] != goal}
        w.expenses = {i: e for i, e in w.expenses.items() if e["goal"] != goal}
        for move in w.transfers.values():  # its deposits stay in Emergency, as nobody's
            move["goal"] = None if move["goal"] == goal else move["goal"]
    if w.rng.random() < 0.5:
        return w.call("DELETE", f"/goals/{goal}"), {"available": held}, {goal: None}, done
    return w.call("PUT", f"/goals/{goal}", status="cancelled"), {"available": held}, {goal: None}, done


STEP = [income, expense, expense, edit_expense, move_expense, delete_expense, transfer, transfer, edit_transfer, delete_transfer, new_goal, reserve, reserve,
        buy, buy, buy, sell, sell, resize, remove, link, link, unlink, park, close_goal]


@pytest.mark.parametrize("seed", range(15))
def test_any_order_keeps_every_figure_true(api, seed):  # noqa: F811
    w = World(api, random.Random(seed))
    before, _ = w.read()
    # Money, a goal holding some and a lot to move about, so few steps are refused for want of them.
    opening = [income, income, new_goal, reserve, buy, link]
    while len(w.log) < STEPS:
        step = opening.pop(0) if opening else w.rng.choice(STEP)
        made = step(w)
        if made is None:
            continue
        response, moves, progress, done = made
        ok = response.status_code in (200, 201, 204)
        sent = response.request
        w.log.append(f"{len(w.log)} {sent.method} {sent.url.path} {sent.content.decode()} -> {response.status_code}")
        story = "\n".join(w.log) + "\n" + response.text[:300]
        assert response.status_code < 500, story
        if ok and done:
            done(_ok(response) if response.content else None)

        after, goals = w.read()
        for name in ("life", "portfolio", "emergency", "available"):
            if ok and moves.get(name, 0) is None:
                continue
            expected = before[name] + (D(str(moves.get(name, 0))) if ok else 0)
            assert after[name] == expected, f"{name}: {after[name]}, not {expected}\n{story}"
        for goal, was in before["progress"].items():
            if goal not in w.goals:
                continue
            if ok and progress.get(goal, 0) is None:
                continue
            expected = was + (D(str(progress.get(goal, 0))) if ok else 0)
            assert after["progress"][goal] == expected, f"progress: {after['progress'][goal]}, not {expected}\n{story}"
        held = D(0)
        for g in goals.values():
            if g["id"] not in w.goals:
                continue
            money = sum(_num(g[k]) for k in ("reservedAmount", "parkedAmount", "spentAmount", "legacyAmount", "investedAmount"))
            assert money == _num(g["currentAmount"]), f"goal money {money}, progress {g['currentAmount']}\n{story}"
            assert _num(g["reservedAmount"]) >= 0 and _num(g["parkedAmount"]) >= 0, story
            held += _num(g["reservedAmount"])
        assert after["available"] == after["life"] - held, story
        before = after
