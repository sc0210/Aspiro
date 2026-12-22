"""A failed request must leave its route and its cause in the log."""

import ast
import json
import logging
from pathlib import Path

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError

import app as app_package
from app.core.exceptions import NotFoundException, setup_exception_handlers
from app.core.logger import JSONFormatter

pytestmark = pytest.mark.unit


@pytest.fixture
def logged(monkeypatch):
    """Call a route that raises `exc`; return the handler's JSON log line."""
    records: list[logging.LogRecord] = []
    handler = logging.Handler()
    handler.emit = records.append
    exceptions_logger = logging.getLogger("app.core.exceptions")
    exceptions_logger.addHandler(handler)

    def call(exc: Exception) -> dict:
        api = FastAPI()
        setup_exception_handlers(api)

        @api.get("/things/{thing_id}")
        async def fail(thing_id: str):
            raise exc

        records.clear()
        TestClient(api, raise_server_exceptions=False).get("/things/7?search=clinic")
        assert len(records) == 1
        return json.loads(JSONFormatter().format(records[0]))

    yield call
    exceptions_logger.removeHandler(handler)


@pytest.mark.parametrize(
    "exc, expected",
    [
        (HTTPException(status_code=500, detail="boom"), {"status_code": 500}),
        (NotFoundException("Thing"), {"status_code": 404}),
        (OperationalError("SELECT 1", {}, Exception("down")), {"exception_type": "OperationalError"}),
        (RuntimeError("boom"), {"exception_type": "RuntimeError"}),
    ],
)
def test_log_line_names_the_request(logged, exc, expected):
    entry = logged(exc)
    assert entry["method"] == "GET"
    # The path alone: a query string can hold what the user searched for.
    assert entry["path"] == "/things/7"
    assert "clinic" not in json.dumps(entry)
    assert expected.items() <= entry.items()


def test_ordinary_log_line_has_no_request_fields():
    record = logging.LogRecord("app.x", logging.INFO, __file__, 1, "hello", None, None)
    assert not {"path", "method", "status_code"} & json.loads(JSONFormatter().format(record)).keys()


def _silent_500s(source: str) -> list[int]:
    """Lines of `except` blocks that answer 500 without logging what they caught."""
    silent = []
    for node in ast.walk(ast.parse(source)):
        if not isinstance(node, ast.ExceptHandler):
            continue
        answers_500 = any(
            isinstance(n, ast.Raise) and n.exc and "500" in ast.unparse(n.exc)
            for n in ast.walk(node)
        )
        if answers_500 and "logger." not in ast.unparse(node):
            silent.append(node.lineno)
    return silent


def test_every_caught_500_logs_its_cause():
    # The guard itself has to be able to fail.
    assert _silent_500s("try:\n    x()\nexcept Exception:\n    raise HTTPException(status_code=500)\n") == [3]

    root = Path(app_package.__file__).parent
    silent = [
        f"{path.relative_to(root)}:{line}"
        for path in sorted(root.rglob("*.py"))
        for line in _silent_500s(path.read_text(encoding="utf-8"))
    ]
    assert silent == []
