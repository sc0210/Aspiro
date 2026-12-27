"""Logs are kept in plain text on the host: no amounts, emails or hashes in them."""
import logging
import sys
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import database, exceptions
from app.core.logger import JSONFormatter


def test_slow_query_log_omits_bind_parameters(caplog, monkeypatch):
    monkeypatch.setattr(logging.getLogger(database.logger.name), "propagate", True)
    context = SimpleNamespace(
        _query_start_time=datetime.now(timezone.utc) - timedelta(hours=1)
    )
    with caplog.at_level(logging.WARNING):
        database.after_cursor_execute(
            None, None, "UPDATE users SET email = $1", ("someone@example.com",), context, False
        )
    assert "UPDATE users SET email" in caplog.text
    assert "someone@example.com" not in caplog.text


def test_database_errors_are_logged_without_row_values():
    text = (
        "UniqueViolationError: duplicate key\nDETAIL:  Key (email)=(someone@example.com) already exists."
        "\n[SQL: INSERT INTO users ...]"
    )
    try:
        raise ValueError(text)
    except ValueError:
        record = logging.LogRecord("app", logging.ERROR, __file__, 1, text, (), sys.exc_info())
    out = JSONFormatter().format(record)
    assert "someone@example.com" not in out
    assert "[SQL: INSERT INTO users" in out


@pytest.mark.asyncio
@pytest.mark.parametrize("status_code, logged", [(400, False), (403, True), (500, True)])
async def test_only_messages_without_user_figures_are_logged(status_code, logged, monkeypatch):
    lines = []
    monkeypatch.setattr(exceptions.logger, "warning", lambda msg, **kw: lines.append(f"{msg} {kw}"))
    request = Request({"type": "http", "method": "POST", "path": "/sell", "headers": []})
    await exceptions.http_exception_handler(request, HTTPException(status_code, "the message"))
    assert "/sell" in lines[0]
    assert ("the message" in lines[0]) is logged


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "error, logged",
    [
        (exceptions.BusinessLogicException("Only NT$1,234 is reserved"), False),
        (exceptions.NotFoundException("Goal"), False),
        (exceptions.AspiroException("the message"), True),  # 500
        (RuntimeError("the message"), True),
    ],
)
async def test_a_refused_request_is_not_logged_as_a_database_error(error, logged, monkeypatch):
    lines = []
    monkeypatch.setattr(database.logger, "error", lambda msg, *a, **kw: lines.append(msg))
    session = AsyncMock(spec=AsyncSession)
    session.__aenter__.return_value = session
    session.__aexit__.return_value = False
    monkeypatch.setattr(database, "async_session", lambda: session)

    dependency = database.get_db()
    await anext(dependency)
    with pytest.raises(type(error)):
        await dependency.athrow(error)

    session.rollback.assert_awaited_once()
    session.commit.assert_not_awaited()
    assert bool(lines) is logged
    if logged:
        assert "the message" in lines[0]
