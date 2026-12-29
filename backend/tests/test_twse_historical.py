"""The exchanges' month reports (TWSE, then TPEx): which months it asks for, how it merges and
trims them, and how the one-month fetch fails. The exchange is never called —
_fetch_twse_month is stubbed for the walk, and urlopen for the fetch itself.
Row parsing has its own tests in test_market_data_service.py.
"""

import io
import json
from datetime import date, timedelta

import pytest

from app.modules.portfolio import market_data_service as mds
from app.modules.portfolio.market_data_service import MarketDataService

pytestmark = [pytest.mark.asyncio, pytest.mark.unit]


def roc(d: date) -> str:
    return f"{d.year - 1911}/{d.month:02d}/{d.day:02d}"


def bar(d: date, close: str) -> list:
    return [roc(d), "1,000", "100", close, close, close, close, "0", "10"]


@pytest.fixture(autouse=True)
def _fresh(monkeypatch):
    mds._symbol_cache.clear()
    monkeypatch.setattr(mds, "business_today", lambda: date(2026, 10, 15))

    async def not_listed_there(self, stock_no, month):
        return []

    # Each test names what the second exchange says; most never get that far.
    monkeypatch.setattr(MarketDataService, "_fetch_tpex_month", not_listed_there)
    yield
    mds._symbol_cache.clear()


@pytest.fixture
def svc():
    return MarketDataService(enable_finlab=False, enable_tradingview=False, enable_yahoo=False)


async def test_walks_each_month_and_keeps_only_the_window(svc, monkeypatch):
    asked = []

    async def month_rows(self, stock_no, month):
        asked.append((stock_no, month))
        if month == date(2026, 9, 1):
            return [bar(date(2026, 9, 1), "90"), bar(date(2026, 9, 30), "95"), ["junk"]]
        return [bar(date(2026, 10, 1), "100"), bar(date(2026, 10, 1), "101")]  # later row wins

    monkeypatch.setattr(MarketDataService, "_fetch_twse_month", month_rows)
    rows = await svc._get_twse_historical("0050.TW", days=30)  # window opens 2026-09-15

    assert asked == [("0050", date(2026, 10, 1)), ("0050", date(2026, 9, 1))]
    assert [(r["date"], r["close"]) for r in rows] == [("2026-09-30", 95.0), ("2026-10-01", 101.0)]

    # Served from cache the second time.
    asked.clear()
    assert await svc._get_twse_historical("0050.TW", days=30) == rows
    assert asked == []


async def test_spans_a_year_boundary(svc, monkeypatch):
    months = []

    async def month_rows(self, stock_no, month):
        months.append(month)
        return [bar(month, "100")]

    monkeypatch.setattr(MarketDataService, "_fetch_twse_month", month_rows)
    monkeypatch.setattr(mds, "business_today", lambda: date(2027, 1, 10))
    assert [r["date"] for r in await svc._get_twse_historical("2330", days=45)] == ["2026-12-01", "2027-01-01"]
    assert months == [date(2027, 1, 1), date(2026, 12, 1), date(2026, 11, 1)]


async def test_a_code_no_exchange_lists_ends_the_walk_early(svc, monkeypatch):
    months = []

    async def month_rows(self, stock_no, month):
        months.append(month)
        return []

    monkeypatch.setattr(MarketDataService, "_fetch_twse_month", month_rows)
    assert await svc._get_twse_historical("9999", days=1825) == []
    assert months == [date(2026, 10, 1), date(2026, 9, 1)]
    # Nothing found is not cached, so the next backfill tries again.
    assert not any(k.startswith("twse_hist:") for k in mds._symbol_cache)


async def test_non_numeric_codes_are_not_listed_securities(svc, monkeypatch):
    async def never(*a, **k):
        raise AssertionError("must not fetch")

    monkeypatch.setattr(MarketDataService, "_fetch_twse_month", never)
    assert await svc._get_twse_historical("AAPL", days=30) == []


async def test_an_otc_stock_comes_from_tpex_with_lots_as_shares(svc, monkeypatch):
    async def nothing(self, stock_no, month):
        return []

    async def month_rows(self, stock_no, month):
        return [bar(date(2026, 10, 14), "549.00")]

    monkeypatch.setattr(MarketDataService, "_fetch_twse_month", nothing)
    monkeypatch.setattr(MarketDataService, "_fetch_tpex_month", month_rows)
    [row] = await svc._get_twse_historical("00679B", days=7)  # a bond ETF: letters are allowed

    assert (row["date"], row["close"], row["source"]) == ("2026-10-14", 549.0, "tpex")
    assert row["volume"] == 1_000_000


async def test_the_exchange_that_answered_is_asked_alone_after_that(svc, monkeypatch):
    asked = []

    def answers(name, rows):
        async def month_rows(self, stock_no, month):
            asked.append(name)
            return rows(month)
        return month_rows

    monkeypatch.setattr(MarketDataService, "_fetch_twse_month", answers("twse", lambda m: []))
    monkeypatch.setattr(MarketDataService, "_fetch_tpex_month", answers("tpex", lambda m: [bar(m, "10")]))
    await svc._get_twse_historical("6488", days=60)
    assert asked == ["twse", "tpex", "tpex", "tpex"]


async def test_a_month_that_failed_is_no_complete_window_and_is_not_cached(svc, monkeypatch):
    """Half a window reported as success would hide the missing closes from Yahoo."""
    async def month_rows(self, stock_no, month):
        return None if month == date(2026, 10, 1) else [bar(date(2026, 9, 30), "95")]

    monkeypatch.setattr(MarketDataService, "_fetch_twse_month", month_rows)
    assert await svc._get_twse_historical("0050", days=30, complete_only=True) == []
    # As a last resort what there is still helps.
    assert [r["date"] for r in await svc._get_twse_historical("0050", days=30)] == ["2026-09-30"]
    assert not any(k.startswith("twse_hist:") for k in mds._symbol_cache)


class _Resp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


@pytest.fixture
def no_pause(monkeypatch):
    async def instant(_seconds):
        return None

    monkeypatch.setattr(mds.asyncio, "sleep", instant)


async def test_fetch_month_returns_rows_on_ok(svc, monkeypatch, no_pause):
    seen = {}

    def urlopen(req, timeout):
        seen["url"] = req.full_url
        seen["ua"] = req.get_header("User-agent")
        return _Resp(json.dumps({"stat": "OK", "data": [bar(date(2026, 10, 1), "100")]}).encode())

    monkeypatch.setattr("urllib.request.urlopen", urlopen)
    rows = await svc._fetch_twse_month("0050", date(2026, 10, 1))

    assert len(rows) == 1
    assert "date=20261001&stockNo=0050" in seen["url"]
    assert seen["ua"] == mds.TWSE_USER_AGENT


@pytest.mark.parametrize(
    "behaviour,expected",
    [
        (lambda req, timeout: _Resp(json.dumps({"stat": "很抱歉，沒有符合條件的資料!"}).encode()), []),
        (lambda req, timeout: _Resp(json.dumps({"stat": "OK"}).encode()), []),
        (lambda req, timeout: (_ for _ in ()).throw(OSError("connection reset")), None),
        (lambda req, timeout: _Resp(b"<html>throttled</html>"), None),
    ],
    ids=["not-ok", "no-data", "network", "not-json"],
)
async def test_fetch_month_tells_no_rows_from_a_failure(svc, monkeypatch, no_pause, behaviour, expected):
    monkeypatch.setattr("urllib.request.urlopen", behaviour)
    assert await svc._fetch_twse_month("0050", date(2026, 10, 1)) == expected


async def test_fetch_tpex_month_reads_its_first_table(monkeypatch):
    svc = MarketDataService(enable_finlab=False, enable_yahoo=False)
    monkeypatch.undo()  # _fresh stubs the very method under test
    seen = {}

    def urlopen(req, timeout):
        seen["url"] = req.full_url
        return _Resp(json.dumps({"stat": "ok", "tables": [{"data": [bar(date(2026, 10, 1), "549.00")]}]}).encode())

    monkeypatch.setattr("urllib.request.urlopen", urlopen)
    monkeypatch.setattr(mds, "TWSE_REQUEST_INTERVAL_SECONDS", 0)
    assert len(await svc._fetch_tpex_month("6488", date(2026, 10, 1))) == 1
    assert "code=6488&date=2026/10/01" in seen["url"]
