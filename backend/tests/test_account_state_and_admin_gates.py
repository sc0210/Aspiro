"""
Account state and admin authority on the paths that used to skip them.

Optional-auth routes and the LINE bot resolved a principal without checking the
account's state, so an account an admin deactivated kept writing.
"""

import pytest

from app.modules.line_bot import service as line_service
from app.modules.line_bot.models import LineUserLink

pytestmark = pytest.mark.asyncio


async def test_deactivated_account_loses_optional_auth_routes(authenticated_client, test_user, async_session):
    assert authenticated_client.get("/api/v1/transactions/").status_code == 200

    from app.modules.users.dependencies import invalidate_user_auth_cache

    test_user.is_active = False
    await async_session.commit()
    invalidate_user_auth_cache(test_user.id)

    assert authenticated_client.get("/api/v1/transactions/").status_code == 403


async def test_line_commands_treat_a_deactivated_account_as_unlinked(async_session, test_user):
    async_session.add(LineUserLink(line_user_id="Udeact", user_id=test_user.id, display_name="t"))
    await async_session.commit()
    assert await line_service._get_link(async_session, "Udeact") is not None

    test_user.is_active = False
    await async_session.commit()
    assert await line_service._get_link(async_session, "Udeact") is None
    # Linking code still sees the row, so it can report "already linked".
    assert await line_service._get_raw_link(async_session, "Udeact") is not None
