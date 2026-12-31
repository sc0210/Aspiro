"""The SQLite test database must hand every UUID back as the UUID it was given.

Models use PostgreSQL's UUID type. On SQLite it is stored as 32 hex digits, but
the column was declared `UUID`, a type name SQLite gives NUMERIC affinity. A
random id whose hex is all digits but one `e` reads as a number on the way in
("1234e5678..." is a float, here infinity), so refreshing the row raised
"'float' object has no attribute 'replace'" and failed whichever test drew it.
"""

from uuid import UUID

import pytest
from sqlalchemy import select

from app.modules.transactions.models import CategoryType, TransactionCategory

pytestmark = [pytest.mark.asyncio, pytest.mark.database]

# Hex digits only, with one "e": a valid number literal to SQLite.
NUMERIC_LOOKING = UUID("1234567812e345678123456781234567")


async def test_a_numeric_looking_id_round_trips(async_session):
    async_session.add(TransactionCategory(
        id=NUMERIC_LOOKING, name="Round trip", type=CategoryType.EXPENSE,
    ))
    await async_session.commit()
    async_session.expunge_all()

    found = (await async_session.execute(
        select(TransactionCategory.id).where(TransactionCategory.id == NUMERIC_LOOKING)
    )).scalar_one()

    assert found == NUMERIC_LOOKING
