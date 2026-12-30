"""
Unit tests for Market Data Service

Tests cover:
- API timeout handling
- Retry logic
- Error handling and fallbacks
- Cache behavior
- Symbol mismatch handling
"""

import sys
import pytest
import asyncio
from decimal import Decimal
from unittest.mock import AsyncMock, patch, MagicMock

from app.modules.portfolio.market_data_service import (
    MarketDataService,
    to_bare_tw_symbol,
    to_yahoo_tw_symbol,
    _parse_twse_row,
)


class TestMarketDataService:
    """Test suite for market data service"""

    @pytest.fixture
    def service(self):
        """Create market data service instance"""
        return MarketDataService(
            tradingview_key="test-key",
            enable_tradingview=True,
            enable_yahoo=True,
        )

    @pytest.mark.asyncio
    async def test_get_current_price_prefers_realtime_quote(self, service):
        """Current price should come from the live quote, not the daily history.

        Regression: the daily history frame lags the live market (its latest row
        can be the prior session's close or a NaN we drop), so deriving current
        price from history[-1] surfaced a stale value (e.g. 0050 at 104.45
        instead of the live 107.80).
        """
        with patch.object(service, '_get_realtime_price', new_callable=AsyncMock,
                          return_value=Decimal("107.80")) as mock_rt:
            with patch.object(service, 'get_historical_data',
                              new_callable=AsyncMock) as mock_hist:
                price = await service.get_current_price("0050", "TW")
                assert price == Decimal("107.80")
                assert mock_rt.called
                # History must not be consulted when a live quote is available
                assert not mock_hist.called

    @pytest.mark.asyncio
    async def test_get_current_price_falls_back_to_history(self, service):
        """When no live quote is available, fall back to the latest historical close"""
        mock_history = [{"date": "2026-06-29", "close": 104.45, "open": 103.0,
                         "high": 105.0, "low": 102.5, "volume": 1000000}]
        with patch.object(service, '_get_realtime_price', new_callable=AsyncMock,
                          return_value=None):
            with patch.object(service, 'get_historical_data',
                              new_callable=AsyncMock, return_value=mock_history):
                price = await service.get_current_price("AAPL", "US")
                assert price == Decimal("104.45")

    @pytest.mark.asyncio
    async def test_get_current_price_fallback_to_yahoo(self, service):
        """Should fallback to real-time Yahoo if historical data unavailable"""
        with patch.object(service, 'get_historical_data', return_value=[]):
            with patch.object(service, '_get_yahoo_current_price',
                              new_callable=AsyncMock,
                              return_value=Decimal("125.50")) as mock_yahoo:
                price = await service.get_current_price("0050", "TW")
                assert price == Decimal("125.50")
                assert mock_yahoo.called

    @pytest.mark.asyncio
    async def test_get_current_price_skip_cash_symbols(self, service):
        """Should skip API calls for cash symbols"""
        price = await service.get_current_price("CASH-TWD", "TW")
        assert price is None

        price = await service.get_current_price("USD-SAVINGS", "US")
        assert price is None

    @pytest.mark.asyncio
    async def test_get_current_price_timeout_raises_exception(self, service):
        """Should handle timeout gracefully — returns None, does not crash"""
        with patch.object(service, '_get_realtime_price',
                          side_effect=asyncio.TimeoutError("API timeout")):
            price = await service.get_current_price("0050", "TW")
            assert price is None

    @pytest.mark.asyncio
    async def test_get_current_price_returns_none_on_all_failures(self, service):
        """Should return None if historical + all real-time providers fail"""
        with patch.object(service, 'get_historical_data', return_value=[]):
            with patch.object(service, '_get_yahoo_current_price',
                              new_callable=AsyncMock, return_value=None):
                price = await service.get_current_price("INVALID", "TW")
                assert price is None


class TestYahooFinanceFallback:
    """Test Yahoo Finance fallback and caching"""

    @pytest.fixture
    def service(self):
        return MarketDataService(enable_yahoo=True)

    @pytest.mark.asyncio
    async def test_yahoo_cache_hit_returns_cached_data(self, service):
        """Should return cached data without API call"""
        cached = [{"date": "2026-03-31", "close": 125.0, "open": 124.0, "high": 126.0, "low": 123.0, "volume": 1000}]
        with patch('app.modules.portfolio.market_data_service._sym_cache_get', return_value=cached) as mock_cache_get:
            result = await service._get_yahoo_historical("0050.TW", days=5)

            assert len(result) == 1
            assert result[0]['close'] == 125.0
            assert mock_cache_get.called == True

    @pytest.mark.asyncio
    async def test_yahoo_empty_history_returns_empty(self, service):
        """Should handle empty history from Yahoo"""
        import pandas as pd

        mock_ticker = MagicMock()
        mock_ticker.history.return_value = pd.DataFrame()  # Empty DataFrame

        mock_yf_mod = MagicMock()
        mock_yf_mod.Ticker.return_value = mock_ticker

        # yfinance is lazy-imported; patch via sys.modules
        with patch.dict(sys.modules, {'yfinance': mock_yf_mod}):
            with patch('app.modules.portfolio.market_data_service._sym_cache_get', return_value=None):
                result = await service._get_yahoo_historical("INVALID", days=5)
                assert result == []

    @pytest.mark.asyncio
    async def test_yahoo_api_error_returns_empty(self, service):
        """Should handle Yahoo API errors gracefully"""
        mock_yf_mod = MagicMock()
        mock_yf_mod.Ticker.side_effect = Exception("API error")

        with patch.dict(sys.modules, {'yfinance': mock_yf_mod}):
            result = await service._get_yahoo_historical("AAPL", days=5)
            assert result == []

    @pytest.mark.asyncio
    async def test_yahoo_current_price_uses_live_quote(self, service):
        """Current price should use fast_info.last_price, not the lagging history.

        Regression: Yahoo's daily history had a NaN row for the current day so
        history[-1] returned the prior session's close (104.45) while the live
        quote correctly reported 107.80.
        """
        import pandas as pd

        mock_ticker = MagicMock()
        mock_ticker.fast_info = {"last_price": 107.8}
        # A stale/NaN daily history that must NOT be used while a live quote exists
        mock_ticker.history.return_value = pd.DataFrame({"Close": [104.45, float("nan")]})

        mock_yf_mod = MagicMock()
        mock_yf_mod.Ticker.return_value = mock_ticker

        with patch.dict(sys.modules, {'yfinance': mock_yf_mod}):
            with patch('app.modules.portfolio.market_data_service._sym_cache_get',
                       return_value=None):
                with patch('app.modules.portfolio.market_data_service._sym_cache_set'):
                    price = await service._get_yahoo_current_price("0050.TW")
                    assert price == Decimal("107.8")

    @pytest.mark.asyncio
    async def test_yahoo_current_price_falls_back_to_history(self, service):
        """When no live quote is available, use the latest historical close"""
        mock_ticker = MagicMock()
        mock_ticker.fast_info = {}  # no last_price → forces history fallback

        mock_yf_mod = MagicMock()
        mock_yf_mod.Ticker.return_value = mock_ticker

        history = [{"date": "2026-06-29", "close": 104.45, "open": 103.0,
                    "high": 105.0, "low": 102.5, "volume": 1000}]

        with patch.dict(sys.modules, {'yfinance': mock_yf_mod}):
            with patch('app.modules.portfolio.market_data_service._sym_cache_get',
                       return_value=None):
                with patch('app.modules.portfolio.market_data_service._sym_cache_set'):
                    with patch.object(service, '_get_yahoo_historical',
                                      new_callable=AsyncMock, return_value=history):
                        price = await service._get_yahoo_current_price("0050.TW")
                        assert price == Decimal("104.45")


class TestHistoricalDataFetching:
    """Test historical data fetching logic"""

    @pytest.fixture
    def service(self):
        return MarketDataService(
            tradingview_key="test-key",
            enable_tradingview=True,
            enable_yahoo=True,
        )

    @pytest.mark.asyncio
    async def test_get_historical_data_tw_uses_yahoo_for_a_long_window(self, service):
        with patch.object(service, '_get_yahoo_historical') as mock_yahoo:
            mock_yahoo.return_value = [{"date": "2026-03-31", "close": 125.0}]

            result = await service.get_historical_data("0050", "TW", days=365)

            assert len(result) == 1
            mock_yahoo.assert_awaited_once_with("0050.TW", 365)

    @pytest.mark.asyncio
    async def test_get_historical_data_us_uses_tradingview(self, service):
        """US stocks should use TradingView"""
        with patch.object(service, '_get_tradingview_historical') as mock_tv:
            mock_tv.return_value = [{"date": "2026-03-31", "close": 180.0}]

            result = await service.get_historical_data("AAPL", "US", days=30)

            assert len(result) == 1
            assert mock_tv.called == True

    @pytest.mark.asyncio
    async def test_get_historical_data_crypto_uses_yahoo(self, service):
        """Crypto should use Yahoo Finance"""
        with patch.object(service, '_get_yahoo_historical') as mock_yahoo:
            mock_yahoo.return_value = [{"date": "2026-03-31", "close": 60000.0}]

            result = await service.get_historical_data("BTC-USD", "CRYPTO", days=30)

            assert len(result) == 1
            assert mock_yahoo.called == True

    @pytest.mark.asyncio
    async def test_get_historical_data_skip_cash_symbols(self, service):
        """Should skip cash symbols"""
        result = await service.get_historical_data("CASH-TWD", "TW", days=30)
        assert result == []


class TestErrorHandling:
    """Test error handling and edge cases"""

    @pytest.fixture
    def service(self):
        return MarketDataService()

    @pytest.mark.asyncio
    async def test_get_current_price_handles_exception(self, service):
        """Should handle unexpected exceptions gracefully"""
        with patch.object(service, '_get_realtime_price') as mock_realtime:
            mock_realtime.side_effect = Exception("Unexpected error")

            price = await service.get_current_price("0050", "TW")

            # Should return None instead of crashing
            assert price is None

    @pytest.mark.asyncio
    async def test_yahoo_import_error_returns_empty(self, service):
        """Should handle ImportError if yfinance not installed"""
        with patch('builtins.__import__', side_effect=ImportError):
            result = await service._get_yahoo_historical("AAPL", days=5)

            assert result == []


class TestTaiwanSymbolNormalization:
    """TW tickers arrive both bare ("0050") and Yahoo-style ("0050.TW").

    The exchanges look a stock up by its bare code while Yahoo requires the
    exchange suffix, so passing a symbol through unnormalised makes one of the
    two providers report the ticker as unknown — which leaves a gap in the
    stored price history and a wrong day-change percentage downstream.
    """

    @pytest.mark.unit
    @pytest.mark.parametrize(
        "symbol,expected",
        [
            ("0050", "0050"),
            ("0050.TW", "0050"),
            ("2330.TWO", "2330"),
            ("AAPL", "AAPL"),
        ],
    )
    def test_to_bare_tw_symbol(self, symbol, expected):
        assert to_bare_tw_symbol(symbol) == expected

    @pytest.mark.unit
    @pytest.mark.parametrize(
        "symbol,expected",
        [
            ("0050", "0050.TW"),
            # Idempotent — must not produce "0050.TW.TW".
            ("0050.TW", "0050.TW"),
            ("2330.TWO", "2330.TWO"),
        ],
    )
    def test_to_yahoo_tw_symbol(self, symbol, expected):
        assert to_yahoo_tw_symbol(symbol) == expected

    @pytest.mark.asyncio
    async def test_twse_fills_a_session_yahoo_dropped(self):
        """TWSE is the last resort when Yahoo comes back empty.

        Yahoo had no bar for 0050 on 2026-08-13; the exchange
        publishes it as 106.70. Without this link the hole persists and every
        chart and day change spanning it is wrong.
        """
        service = MarketDataService(
            enable_yahoo=True
        )
        twse_bars = [
            {"date": "2026-08-13", "open": 106.5, "high": 107.0,
             "low": 106.0, "close": 106.7, "volume": 1, "source": "twse"},
        ]

        with patch.object(service, "_get_yahoo_historical", return_value=[]):
            with patch.object(
                service, "_get_twse_historical", return_value=twse_bars
            ) as mock_twse:
                result = await service.get_historical_data("0050", "TW", days=90)

        mock_twse.assert_awaited_once()
        assert result == twse_bars

    @pytest.mark.asyncio
    async def test_the_exchange_comes_first_for_a_short_window(self):
        """The daily sync stores official closes; Yahoo is not asked."""
        service = MarketDataService(enable_yahoo=True)
        bars = [{"date": "2026-12-28", "close": 88.85, "source": "twse"}]

        with patch.object(service, "_get_twse_historical", return_value=bars), \
                patch.object(service, "_get_yahoo_historical") as yahoo:
            assert await service.get_historical_data("0050", "TW", days=7) == bars

        yahoo.assert_not_called()

    @pytest.mark.asyncio
    async def test_a_current_price_does_not_wait_for_the_exchange(self):
        """Someone is waiting on a lookup; the exchange is paced and queued."""
        service = MarketDataService(enable_yahoo=True)
        bars = [{"date": "2026-12-28", "close": 88.85, "source": "yahoo"}]

        with patch.object(service, "_get_realtime_price", return_value=None), \
                patch.object(service, "_get_yahoo_historical", return_value=bars), \
                patch.object(service, "_get_twse_historical") as twse:
            assert await service.get_current_price("0050", "TW") == Decimal("88.85")

        twse.assert_not_called()

    @pytest.mark.asyncio
    async def test_a_silent_exchange_falls_back_to_yahoo_once(self):
        service = MarketDataService(enable_yahoo=True)
        bars = [{"date": "2026-12-28", "close": 88.85, "source": "yahoo"}]

        with patch.object(service, "_get_twse_historical", return_value=[]) as twse, \
                patch.object(service, "_get_yahoo_historical", return_value=bars):
            assert await service.get_historical_data("0050", "TW", days=7) == bars

        twse.assert_awaited_once()

    @pytest.mark.asyncio
    async def test_yahoo_history_is_the_price_traded_at(self):
        """The default adjusts every close before an ex-dividend day downwards."""
        import pandas as pd

        service = MarketDataService(enable_yahoo=True)
        frame = pd.DataFrame(
            {"Open": [1.0], "High": [1.0], "Low": [1.0], "Close": [1.0], "Volume": [5]},
            index=pd.to_datetime(["2026-12-28"]),
        )
        with patch("yfinance.Ticker") as ticker:
            ticker.return_value.history.return_value = frame
            bars = await service._get_yahoo_historical("UNADJ.TW", 7)

        assert ticker.return_value.history.call_args.kwargs["auto_adjust"] is False
        assert bars[0]["source"] == "yahoo"

    @pytest.mark.asyncio
    async def test_twse_not_consulted_when_yahoo_succeeds(self):
        """A year's backfill does not walk the exchange month by month."""
        service = MarketDataService(
            enable_yahoo=True
        )
        yahoo_bars = [{"date": "2026-08-13", "close": 106.7}]

        with patch.object(service, "_get_yahoo_historical", return_value=yahoo_bars):
            with patch.object(service, "_get_twse_historical") as mock_twse:
                result = await service.get_historical_data("0050", "TW", days=90)

        mock_twse.assert_not_called()
        assert result == yahoo_bars

    @pytest.mark.unit
    @pytest.mark.parametrize(
        "row,expected_date,expected_close",
        [
            # Republic-of-China year: 115 + 1911 = 2026. Thousands separators.
            (
                ["115/08/13", "12,345", "1,000", "106.50", "107.00",
                 "106.00", "106.70", "+0.10", "5000"],
                "2026-08-13",
                106.7,
            ),
            (["115/01/02", "1", "1", "1.0", "1.0", "1.0", "99.95", "0", "1"],
             "2026-01-02", 99.95),
        ],
    )
    def test_parse_twse_row(self, row, expected_date, expected_close):
        parsed = _parse_twse_row(row)
        assert parsed is not None
        assert parsed["date"] == expected_date
        assert parsed["close"] == expected_close
        assert parsed["source"] == "twse"

    @pytest.mark.unit
    @pytest.mark.parametrize(
        "row",
        [
            # Suspended / no trades — "--" must not become a bar.
            ["115/08/13", "0", "0", "--", "--", "--", "--", "0", "0"],
            ["115/08/13", "0", "0", "1.0", "1.0", "1.0", "0.00", "0", "0"],
            ["not-a-date", "1", "1", "1", "1", "1", "1", "0", "1"],
            ["115/08/13"],  # truncated
            [],
        ],
    )
    def test_parse_twse_row_rejects_non_bars(self, row):
        assert _parse_twse_row(row) is None


# Run with: pytest tests/test_market_data_service.py -v
# Run with coverage: pytest tests/test_market_data_service.py --cov=app.modules.portfolio.market_data_service


class TestTaiwanLiveQuote:
    """The exchange's own quote page, ahead of Yahoo's twenty-minute delay."""

    @pytest.fixture
    def service(self):
        from app.modules.portfolio import market_data_service as mds

        mds._symbol_cache.clear()
        yield MarketDataService(enable_yahoo=True)
        mds._symbol_cache.clear()

    @staticmethod
    def _answers(*quotes):
        import io
        import json

        class Resp(io.BytesIO):
            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

        return patch("urllib.request.urlopen", side_effect=lambda *a, **k: Resp(json.dumps({"msgArray": list(quotes)}).encode()))

    @pytest.mark.asyncio
    async def test_the_last_trade_and_the_previous_close(self, service):
        with self._answers({"c": "", "z": "-"}, {"c": "6488", "z": "578.0000", "y": "532.0000"}), \
                patch.object(service, "_get_yahoo_current_price") as yahoo:
            assert await service.get_current_price("6488", "TW") == Decimal("578.0")
            assert await service.get_previous_close("6488", "TW") == Decimal("532.0")
        yahoo.assert_not_called()

    @pytest.mark.asyncio
    async def test_between_trades_the_last_one_still_counts(self, service):
        with self._answers({"c": "0050", "z": "-", "y": "88.8500", "trade": {"z": "91.0500", "t": "11:24:59"}}):
            assert await service.get_current_price("0050", "TW") == Decimal("91.05")

    @pytest.mark.asyncio
    @pytest.mark.parametrize("answer", [
        {"c": "0050", "z": "-", "y": "88.8500"},  # before the first trade
        {"c": "", "z": "-"},                      # neither exchange lists it
    ])
    async def test_no_trade_falls_back_to_yahoo(self, service, answer):
        with self._answers(answer), \
                patch.object(service, "_get_yahoo_current_price", return_value=Decimal("90.9")):
            assert await service.get_current_price("0050", "TW") == Decimal("90.9")

    @pytest.mark.asyncio
    async def test_a_stalled_exchange_falls_back_to_yahoo(self, service):
        with patch("urllib.request.urlopen", side_effect=TimeoutError), \
                patch.object(service, "_get_yahoo_current_price", return_value=Decimal("90.9")):
            assert await service.get_current_price("0050", "TW") == Decimal("90.9")

    @pytest.mark.asyncio
    async def test_many_codes_are_one_request_and_a_stall_is_waited_out_once(self, service):
        with self._answers({"c": "0050", "z": "91.0", "y": "88.85"}, {"c": "2330", "z": "2140.0", "y": "2120.0"}) as urlopen:
            await service.prefetch_twse_quotes(["0050", "2330.TW", "9999", "AAPL"])
            assert await service._get_twse_live_price("0050") == Decimal("91.0")
            assert await service._get_twse_live_price("2330") == Decimal("2140.0")
            assert await service._get_twse_live_price("9999") is None
        assert urlopen.call_count == 1
        assert "AAPL" not in urlopen.call_args.args[0].full_url

        with patch("urllib.request.urlopen", side_effect=TimeoutError) as stalled:
            await service.prefetch_twse_quotes(["2317", "2454"])
            assert await service._get_twse_live_price("2317") is None
        assert stalled.call_count == 1

    @pytest.mark.asyncio
    @pytest.mark.parametrize("attempts,price,calls", [(1, None, 1), (3, Decimal("91.0"), 3)])
    async def test_a_scheduled_run_asks_again_after_a_stall_or_an_empty_answer(
        self, service, monkeypatch, attempts, price, calls
    ):
        monkeypatch.setattr("app.modules.portfolio.market_data_service.TWSE_REQUEST_INTERVAL_SECONDS", 0)
        with self._answers() as empty, self._answers({"c": "0050", "z": "91.0", "y": "88.85"}) as urlopen:
            replies = [TimeoutError, empty.side_effect(), urlopen.side_effect()]
            urlopen.side_effect = replies
            await service.prefetch_twse_quotes(["0050"], attempts=attempts)
            assert await service._get_twse_live_price("0050") == price
        assert urlopen.call_count == calls
