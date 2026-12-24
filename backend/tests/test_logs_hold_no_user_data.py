"""Logs are kept in plain text on the host: no amounts, emails or hashes in them."""
import logging
import sys
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from app.core import database
from app.core.exceptions import _loggable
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


@pytest.mark.parametrize("status_code, logged", [(400, False), (500, True)])
def test_only_server_error_messages_are_logged(status_code, logged):
    assert ("120 shares" in _loggable(status_code, "You have 120 shares")) is logged
