"""
The /loans/{id}/payment path keeps balance == principal - Σ principal_portion.

test_loan_balance_invariant.py covers the expense-link path (a transaction
whose loan_id is set from the transactions page). This is the other door: the
loan page records, edits and deletes payments directly, and flips the loan
between active and paid_off as the balance crosses zero.
"""

from decimal import Decimal
from uuid import uuid4

import pytest
import pytest_asyncio

pytestmark = pytest.mark.database
BASE = "/api/v1/loans"


def _create_loan(client, principal="1000"):
    r = client.post(f"{BASE}/", json={
        "name": "Car loan", "account_type": "personal_loan", "principal_amount": principal,
        "interest_rate": "2.5", "minimum_payment": "100", "payment_due_day": 15,
        "start_date": "2026-01-01",
    })
    assert r.status_code == 201, r.text
    return r.json()["data"]["id"]


def _pay(client, loan_id, principal, interest="10", date="2026-02-15"):
    total = str(Decimal(principal) + Decimal(interest))
    return client.post(f"{BASE}/{loan_id}/payment", json={
        "payment_date": date, "total_amount": total,
        "principal_portion": principal, "interest_portion": interest,
    })


def _loan(client, loan_id):
    r = client.get(f"{BASE}/{loan_id}")
    assert r.status_code == 200, r.text
    return r.json()["data"]


def _payments(client, loan_id):
    r = client.get(f"{BASE}/{loan_id}/payments")
    assert r.status_code == 200, r.text
    return r.json()["data"]


def _assert_invariant(client, loan_id):
    loan = _loan(client, loan_id)
    paid = sum(Decimal(str(p["principal_portion"])) for p in _payments(client, loan_id))
    assert Decimal(str(loan["current_balance"])) == Decimal(str(loan["principal_amount"])) - paid
    return loan


def test_payment_lifecycle_keeps_the_balance_invariant(authenticated_client):
    client = authenticated_client
    loan_id = _create_loan(client)

    assert _pay(client, loan_id, "400").status_code == 201
    loan = _assert_invariant(client, loan_id)
    assert Decimal(str(loan["current_balance"])) == Decimal("600")
    assert loan["status"] == "active"

    # More principal than is owed is refused and changes nothing.
    r = _pay(client, loan_id, "700")
    assert r.status_code == 400
    assert Decimal(str(_assert_invariant(client, loan_id)["current_balance"])) == Decimal("600")

    # Paying exactly the balance closes the loan.
    assert _pay(client, loan_id, "600", date="2026-03-15").status_code == 201
    loan = _assert_invariant(client, loan_id)
    assert Decimal(str(loan["current_balance"])) == Decimal("0")
    assert loan["status"] == "paid_off"

    # A paid-off loan takes no more payments.
    assert _pay(client, loan_id, "1", date="2026-04-15").status_code == 400
    assert len(_payments(client, loan_id)) == 2

    # Editing the closing payment down reopens the loan.
    closing = next(p for p in _payments(client, loan_id) if Decimal(str(p["principal_portion"])) == 600)
    r = client.put(f"{BASE}/{loan_id}/payments/{closing['transaction_id']}", json={
        "total_amount": "510", "principal_portion": "500", "interest_portion": "10",
    })
    assert r.status_code == 200, r.text
    loan = _assert_invariant(client, loan_id)
    assert Decimal(str(loan["current_balance"])) == Decimal("100")
    assert loan["status"] == "active"

    # Deleting a payment restores its principal.
    first = next(p for p in _payments(client, loan_id) if Decimal(str(p["principal_portion"])) == 400)
    assert client.delete(f"{BASE}/{loan_id}/payments/{first['transaction_id']}").status_code == 204
    loan = _assert_invariant(client, loan_id)
    assert Decimal(str(loan["current_balance"])) == Decimal("500")


def test_editing_a_payment_above_the_principal_is_refused(authenticated_client):
    client = authenticated_client
    loan_id = _create_loan(client, principal="1000")
    _pay(client, loan_id, "300")
    payment = _payments(client, loan_id)[0]

    r = client.put(f"{BASE}/{loan_id}/payments/{payment['transaction_id']}", json={
        "total_amount": "1510", "principal_portion": "1500", "interest_portion": "10",
    })
    assert r.status_code == 400
    loan = _assert_invariant(client, loan_id)
    assert Decimal(str(loan["current_balance"])) == Decimal("700")


def test_unknown_payment_is_404(authenticated_client):
    client = authenticated_client
    loan_id = _create_loan(client)
    assert client.delete(f"{BASE}/{loan_id}/payments/{uuid4()}").status_code == 404


def test_list_and_summary(authenticated_client):
    client = authenticated_client

    empty = client.get(f"{BASE}/summary")
    assert empty.status_code == 200, empty.text
    assert empty.json()["data"]["loan_count"] == 0
    assert Decimal(str(empty.json()["data"]["total_debt"])) == 0
    assert client.get(f"{BASE}/").json()["data"] == []

    a = _create_loan(client, principal="1000")
    _create_loan(client, principal="2500")
    _pay(client, a, "200")

    loans = client.get(f"{BASE}/").json()["data"]
    assert len(loans) == 2
    summary = client.get(f"{BASE}/summary").json()["data"]
    assert summary["loan_count"] == 2
    assert Decimal(str(summary["total_debt"])) == Decimal("3300")


@pytest_asyncio.fixture
async def other_user(async_session):
    from app.modules.users.models import User, UserRole, UserStatus

    user = User(id=uuid4(), email="other@example.com", name="Other", hashed_password="x",
                is_active=True, is_verified=True, role=UserRole.USER, status=UserStatus.ACTIVE,
                access_tier="premium")
    async_session.add(user)
    await async_session.commit()
    return user


def test_another_users_loan_is_not_found(authenticated_client, other_user):
    """Loans are scoped to their owner: another user's loan reads as missing and
    can't be paid against."""
    from app.modules.users.security import jwt_manager

    client = authenticated_client
    loan_id = _create_loan(client)
    own = client.headers["Authorization"]
    client.headers["Authorization"] = "Bearer " + jwt_manager.create_access_token(
        {"sub": str(other_user.id), "email": other_user.email})
    try:
        assert client.get(f"{BASE}/{loan_id}").status_code == 404
        # record_payment reports a loan it can't find as a 400 ("Loan not found").
        assert _pay(client, loan_id, "100").status_code == 400
        assert client.get(f"{BASE}/").json()["data"] == []
    finally:
        client.headers["Authorization"] = own
    assert _payments(client, loan_id) == []
    assert Decimal(str(_loan(client, loan_id)["current_balance"])) == Decimal("1000")


def test_editing_a_loan_can_clear_its_optional_fields(authenticated_client):
    """null clears lender, term and notes; a field left out keeps its value."""
    client = authenticated_client
    loan_id = _create_loan(client)
    filled = {"lender_name": "A bank", "term_months": 24, "notes": "Call in June"}
    assert client.put(f"{BASE}/{loan_id}", json=filled).status_code == 200

    assert client.put(f"{BASE}/{loan_id}", json={"name": "Renamed"}).status_code == 200
    loan = _loan(client, loan_id)
    assert {k: loan[k] for k in filled} == filled

    r = client.put(f"{BASE}/{loan_id}", json=dict.fromkeys(filled))
    assert r.status_code == 200, r.text
    loan = _loan(client, loan_id)
    assert {k: loan[k] for k in filled} == dict.fromkeys(filled)
    assert loan["name"] == "Renamed"


def test_null_for_a_required_loan_field_is_ignored(authenticated_client):
    client = authenticated_client
    loan_id = _create_loan(client)
    r = client.put(f"{BASE}/{loan_id}", json={"name": None, "interest_rate": None, "status": None})
    assert r.status_code == 200, r.text
    loan = _loan(client, loan_id)
    assert loan["name"] == "Car loan"
    assert Decimal(str(loan["interest_rate"])) == Decimal("2.5")
    assert loan["status"] == "active"


def test_editing_a_payment_can_clear_its_note(authenticated_client):
    client = authenticated_client
    loan_id = _create_loan(client)
    txn_id = _pay(client, loan_id, "100").json()["data"]["transaction_id"]
    url = f"{BASE}/{loan_id}/payments/{txn_id}"

    assert client.put(url, json={"notes": "Paid late"}).status_code == 200
    assert client.put(url, json={"payment_date": "2026-02-16"}).status_code == 200
    assert _payments(client, loan_id)[0]["notes"] == "Paid late"

    r = client.put(url, json={"notes": None})
    assert r.status_code == 200, r.text
    assert _payments(client, loan_id)[0]["notes"] is None
    _assert_invariant(client, loan_id)


def test_loans_carry_their_latest_payment_date(authenticated_client):
    """The home page's waiting card hides a loan already paid this cycle."""
    client = authenticated_client
    loan_id = _create_loan(client)
    assert _loan(client, loan_id)["last_payment_date"] is None
    assert _pay(client, loan_id, "100", date="2026-02-15").status_code == 201
    assert _pay(client, loan_id, "100", date="2026-03-10").status_code == 201
    assert _loan(client, loan_id)["last_payment_date"] == "2026-03-10"
    listed = client.get(f"{BASE}/").json()["data"]
    assert [l["last_payment_date"] for l in listed if l["id"] == loan_id] == ["2026-03-10"]


# ── A payment that takes nothing off, and one that never said what it took off ──

def _interest_only(client, loan_id, interest="50"):
    r = _pay(client, loan_id, "0", interest=interest)
    assert r.status_code == 201, r.text
    return r.json()["data"]["transaction_id"]


def _link_expense(client, loan_id, category, amount="300"):
    """Pay from the transactions page: linked to the loan, no principal given."""
    r = client.post("/api/v1/transactions/", json={
        "type": "expense", "amount": amount, "currency": "TWD", "description": "pay",
        "transaction_date": "2026-02-15", "category_id": str(category.id), "loan_id": loan_id,
    })
    assert r.status_code in (200, 201), r.text
    return next(p for p in _payments(client, loan_id) if p["total_amount"] == f"{amount}.00")


def _balance(client, loan_id):
    return Decimal(str(_assert_invariant(client, loan_id)["current_balance"]))


@pytest.mark.parametrize("door", ["loan page", "transactions page"])
def test_deleting_an_interest_only_payment_leaves_the_debt_alone(authenticated_client, door):
    """Principal 0 was read as "not given", so the whole payment went back on the debt."""
    client = authenticated_client
    loan_id = _create_loan(client)
    _pay(client, loan_id, "400")
    payment = _interest_only(client, loan_id)
    assert _balance(client, loan_id) == 600

    url = f"{BASE}/{loan_id}/payments/{payment}" if door == "loan page" else f"/api/v1/transactions/{payment}"
    assert client.delete(url).status_code in (200, 204)
    assert _balance(client, loan_id) == 600


def test_editing_an_interest_only_payment_on_transactions_leaves_the_debt_alone(authenticated_client):
    client = authenticated_client
    loan_id = _create_loan(client)
    payment = _interest_only(client, loan_id)

    r = client.put(f"/api/v1/transactions/{payment}", json={"amount": "80"})
    assert r.status_code == 200, r.text
    assert _balance(client, loan_id) == 1000

    # It needs no room on the loan, so it stays editable once the loan is paid off.
    _pay(client, loan_id, "1000")
    r = client.put(f"/api/v1/transactions/{payment}", json={"amount": "90"})
    assert r.status_code == 200, r.text
    assert _balance(client, loan_id) == 0
    assert _loan(client, loan_id)["status"] == "paid_off"


def test_a_payment_linked_on_transactions_is_listed_and_editable(authenticated_client, test_category):
    """It stores no split: the whole amount came off, and that is what the history says."""
    client = authenticated_client
    loan_id = _create_loan(client)
    payment = _link_expense(client, loan_id, test_category)
    assert (payment["principal_portion"], Decimal(payment["interest_portion"])) == ("300.00", 0)
    assert _balance(client, loan_id) == 700

    url = f"{BASE}/{loan_id}/payments/{payment['transaction_id']}"
    r = client.put(url, json={"notes": "March"})
    assert r.status_code == 200, r.text
    assert _balance(client, loan_id) == 700

    # Raising the amount alone raises what came off, within what is owed.
    assert client.put(url, json={"total_amount": "1100"}).status_code == 400
    assert _balance(client, loan_id) == 700
    assert client.put(url, json={"total_amount": "500"}).status_code == 200
    assert _balance(client, loan_id) == 500

    r = client.put(url, json={"total_amount": "500", "principal_portion": "450", "interest_portion": "50"})
    assert r.status_code == 200, r.text
    assert _balance(client, loan_id) == 550
