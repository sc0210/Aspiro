"""
Market Data Service for Aspiro Portfolio

This service routes market data requests to appropriate APIs based on market type:
- Taiwan closes: the exchanges' own reports (TWSE, TPEx), then Yahoo Finance
- Taiwan live quotes: the exchanges' quote page, then Yahoo Finance
- TradingView for US and global stocks
- Yahoo Finance for other live quotes, and as fallback

⚡ ROBUSTNESS IMPROVEMENTS (2026-04-01):
1. 10-30 second timeouts on all API calls
2. Retry logic with exponential backoff (3 attempts)
3. NaN validation before returning data
4. Fallback strategies when primary provider fails
"""

import logging
import asyncio
import math
from datetime import timedelta, date as date_cls
from typing import List, Dict, Optional, Any
from decimal import Decimal

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Module-level in-memory TTL cache replacing Redis symbol-level caching.
# Structure: key -> {"value": ..., "expires_at": float}
# ---------------------------------------------------------------------------

from app.utils.ttl_cache import ttl_get, ttl_set  # noqa: E402

_symbol_cache: dict = {}


def _sym_cache_get(key: str):
    return ttl_get(_symbol_cache, key)


def _sym_cache_set(key: str, value, ttl: int) -> None:
    ttl_set(_symbol_cache, key, value, ttl)


# Yahoo's exchange codes for US listings, folded into the two the holding form
# offers (NYSE Arca and NYSE American count as NYSE).
US_EXCHANGE_BY_YAHOO_CODE = {
    "NMS": "NASDAQ", "NGM": "NASDAQ", "NCM": "NASDAQ", "NAS": "NASDAQ", "NGS": "NASDAQ", "NIM": "NASDAQ",
    "NYQ": "NYSE", "NYS": "NYSE", "PCX": "NYSE", "ASE": "NYSE", "BTS": "NYSE",
}


# Taiwan tickers reach us in both forms: bare ("0050"), and Yahoo-style ("0050.TW")
# from holdings created through the US path. The exchanges and Yahoo want opposite
# forms, so normalise per provider rather than trusting whatever the caller passed.
# The spellings themselves live in `symbols`, which also decides which one gets stored.
from .symbols import (
    _TW_SUFFIXES,
    is_tw_code,
    to_bare_tw_symbol,
    to_yahoo_tw_symbol,
)
from app.utils.datetime_helpers import business_today, utc_now


# TWSE rejects requests without a browser-ish UA, and throttles at roughly
# 3 requests / 5 seconds — exceeded, it starts returning empty payloads.
TWSE_USER_AGENT = "Mozilla/5.0 (compatible; Aspiro/1.0)"
TWSE_REQUEST_INTERVAL_SECONDS = 2.0
# The exchanges serve one month per request, so they are asked first only for a
# window this short: the daily syncs and the trend page's 30 days (which asks for
# two weeks more, to reach the close before it), not a year's backfill.
OFFICIAL_FIRST_MAX_DAYS = 45
# One request at a time: a sync fetches several symbols at once.
_official_request_lock = asyncio.Lock()

# STOCK_DAY row layout:
#   [date, volume, turnover, open, high, low, close, change, transactions]
_TWSE_DATE, _TWSE_VOLUME = 0, 1
_TWSE_OPEN, _TWSE_HIGH, _TWSE_LOW, _TWSE_CLOSE = 3, 4, 5, 6

# Dates come as Republic-of-China years: "115/08/13" is 2026-08-13.
_ROC_YEAR_OFFSET = 1911


def _twse_number(raw: Any) -> Optional[float]:
    """Parse a TWSE cell: thousands separators, and "--" for a no-trade day."""
    if raw is None:
        return None
    text_val = str(raw).replace(",", "").strip()
    if not text_val or text_val in {"--", "---", "X"}:
        return None
    try:
        value = float(text_val)
    except ValueError:
        return None
    return value if math.isfinite(value) else None


def _parse_twse_row(row: List[str]) -> Optional[Dict[str, Any]]:
    """One STOCK_DAY row -> the same dict shape the other providers return.

    TPEx's tradingStock rows have the same layout, dates included.
    """
    if not row or len(row) <= _TWSE_CLOSE:
        return None

    try:
        roc_year, month, day = str(row[_TWSE_DATE]).split("/")
        iso_date = date_cls(
            int(roc_year) + _ROC_YEAR_OFFSET, int(month), int(day)
        ).isoformat()
    except (ValueError, TypeError):
        return None

    close = _twse_number(row[_TWSE_CLOSE])
    if close is None or close <= 0:
        # Suspended or no trades — no bar to record.
        return None

    volume = _twse_number(row[_TWSE_VOLUME])
    return {
        "date": iso_date,
        "open": _twse_number(row[_TWSE_OPEN]),
        "high": _twse_number(row[_TWSE_HIGH]),
        "low": _twse_number(row[_TWSE_LOW]),
        "close": close,
        "volume": int(volume) if volume is not None else None,
        "source": "twse",
    }


# The exchanges' own quote page: about a minute behind, where Yahoo's Taiwan quotes
# are twenty. It answers in 0.1 s but stalls for 15 s now and then: a short wait, then
# Yahoo, inside the 10 s a price lookup has.
TWSE_LIVE_URL = "https://mis.twse.com.tw/stock/api/getStockInfo.jsp?json=1&delay=0&ex_ch="
TWSE_LIVE_TIMEOUT_SECONDS = 3.0
# Half of a day's scheduled runs hit such a stall (2026-12-30). Nobody waits on those,
# so they ask again on a new connection before settling for Yahoo.
TWSE_LIVE_JOB_ATTEMPTS = 3


def resolve_symbol_market(symbol: str, candidate_markets) -> str:
    """Pick the market to fetch a symbol under when holdings disagree.

    ``PortfolioHolding.market`` is user-supplied and often wrong — the same
    ticker shows up as both TW and US across holdings. Every batch fetch is
    keyed by symbol, so letting row order decide the provider sends a TW ETF to
    the US provider, which 404s and drops the caller onto a stale fallback.
    """
    base = (symbol or "").upper()

    # A Taiwan ticker is recognisable from the symbol itself (a listed code,
    # "00631L" included, or a Yahoo suffix), so trust that over any market label
    # attached to it. Another exchange's suffix ("0700.HK") is not one.
    if base.endswith(_TW_SUFFIXES) or base.isdigit() or is_tw_code(base):
        return "TW"

    labels = {m for m in candidate_markets if m}
    if len(labels) == 1:
        return next(iter(labels))

    # Genuinely ambiguous: prefer an exchange-specific label over the "US"
    # default, which is what an unset market falls back to.
    non_us = sorted(m for m in labels if m.upper() != "US")
    return non_us[0] if non_us else "US"


class MarketDataService:
    """
    Unified market data service that routes to appropriate API providers
    """

    def __init__(
        self,
        tradingview_key: Optional[str] = None,
        enable_tradingview: bool = True,
        enable_yahoo: bool = True,
    ):
        """
        Initialize market data service

        Args:
            tradingview_key: TradingView API key for US stocks
            enable_tradingview: Whether to enable TradingView integration
            enable_yahoo: Whether to enable Yahoo Finance fallback
        """
        self.tradingview_key = tradingview_key
        self.enable_tradingview = enable_tradingview and bool(tradingview_key)
        self.enable_yahoo = enable_yahoo

        logger.debug(
            f"MarketDataService initialized - "
            f"TradingView: {self.enable_tradingview}, "
            f"Yahoo: {self.enable_yahoo}"
        )

    async def get_historical_data(
        self, symbol: str, market: str, days: int = 365, official_first: bool = True
    ) -> List[Dict[str, Any]]:
        """
        Get historical price data for a symbol

        Args:
            symbol: Stock symbol (e.g., "0050", "AAPL", "BTC-USD")
            market: Market type ("TW", "US", "CRYPTO", etc.)
            days: Number of days of historical data
            official_first: Ask the exchange before the other Taiwan providers. It is
                paced, so a caller with someone waiting says no.

        Returns:
            List of historical data points with date, open, high, low, close, volume
        """
        # Skip API calls for cash/non-tradeable symbols
        if symbol.startswith(("CASH-", "EMERGENCY-", "CPF-", "TWD-", "USD-", "SGD-")):
            logger.debug(f"Skipping historical data fetch for cash symbol: {symbol}")
            return []

        logger.debug(f"Fetching historical data: {symbol} ({market}) - {days} days")

        try:
            if market == "TW":
                # The exchange's own closes first: free, no quota, and what the
                # others are derived from. Yahoo drops sessions.
                official_first = official_first and days <= OFFICIAL_FIRST_MAX_DAYS
                if official_first:
                    official = await self._get_twse_historical(symbol, days, complete_only=True)
                    if official:
                        return official
                    logger.warning(f"⚠️ No exchange report for {symbol}, trying other providers")

                # ⚡ FALLBACK: Use Yahoo Finance (add .TW suffix if not present)
                if self.enable_yahoo:
                    yahoo_symbol = to_yahoo_tw_symbol(symbol)
                    logger.debug(f"📥 Falling back to Yahoo for {symbol}")
                    yahoo_data = await self._get_yahoo_historical(yahoo_symbol, days)
                    if yahoo_data:
                        logger.debug(f"✅ Yahoo fallback success for {symbol}")
                        return yahoo_data
                    logger.warning(f"⚠️ Yahoo also failed for {symbol}")

                # ⚡ LAST RESORT: the exchange itself. Yahoo drops
                # individual sessions — it lacked 0050's 2026-08-13 bar, which
                # the exchange publishes as 106.70 — and a hole in the series
                # misstates every chart and day change spanning it.
                if not official_first:
                    twse_data = await self._get_twse_historical(symbol, days)
                    if twse_data:
                        logger.info(f"✅ TWSE fallback success for {symbol}")
                        return twse_data

                logger.warning(f"⚠️ No TW provider returned data for {symbol}")
                return []

            elif market in ["US", "NYSE", "NASDAQ"]:
                # US stocks - use TradingView or Yahoo fallback
                if self.enable_tradingview:
                    return await self._get_tradingview_historical(symbol, days)
                elif self.enable_yahoo:
                    return await self._get_yahoo_historical(symbol, days)
                else:
                    logger.warning("No provider available for US stocks")
                    return []

            elif market in ("TW-INDEX", "FX"):
                # Indices (^TWII) and FX pairs (TWD=X) are Yahoo-only and keep
                # their symbol as is: the TW path would append ".TW".
                if self.enable_yahoo:
                    return await self._get_yahoo_historical(symbol, days)
                return []

            elif market == "CRYPTO":
                # Cryptocurrency - use Yahoo Finance
                if self.enable_yahoo:
                    return await self._get_yahoo_historical(symbol, days)
                else:
                    logger.warning("No provider available for crypto")
                    return []

            else:
                # Unknown market - try Yahoo Finance
                logger.warning(f"Unknown market type: {market}, using Yahoo fallback")
                if self.enable_yahoo:
                    return await self._get_yahoo_historical(symbol, days)
                return []

        except Exception as e:
            logger.error(f"Error fetching historical data for {symbol}: {str(e)}")
            return []

    async def _get_tradingview_historical(
        self, symbol: str, days: int
    ) -> List[Dict[str, Any]]:
        """
        Fetch historical data from TradingView API (US/global stocks)

        Args:
            symbol: Stock symbol (e.g., "AAPL", "TSLA")
            days: Number of days of historical data

        Returns:
            List of historical data points
        """
        try:
            from tradingview_ta import TA_Handler, Interval

            logger.info(f"Fetching TradingView data for {symbol}")

            # TradingView TA library provides analysis, not historical data
            # For historical data, you'd need to use TradingView's WebSocket API
            # or REST API which requires different approach

            # This is a simplified implementation using current data only
            handler = TA_Handler(
                symbol=symbol,
                exchange="NASDAQ",
                screener="america",
                interval=Interval.INTERVAL_1_DAY,
            )

            analysis = handler.get_analysis()

            # Note: TradingView TA doesn't provide historical data easily
            # You might need to use their charting library or REST API
            # For now, return current data point only
            current_data = {
                "date": utc_now().isoformat(),
                "open": analysis.indicators.get("open", 0),
                "high": analysis.indicators.get("high", 0),
                "low": analysis.indicators.get("low", 0),
                "close": analysis.indicators.get("close", 0),
                "volume": analysis.indicators.get("volume", 0),
            }

            logger.warning(
                f"TradingView TA only provides current data, not full {days} days history"
            )
            return [current_data]

        except ImportError:
            logger.error("TradingView-TA package not installed")
            return []
        except Exception as e:
            logger.error(f"TradingView API error for {symbol}: {str(e)}")
            return []

    async def _get_yahoo_historical(
        self, symbol: str, days: int
    ) -> List[Dict[str, Any]]:
        """
        Fetch historical data from Yahoo Finance (fallback for all markets)

        ⚡ OPTIMIZATION: Redis cache with 1-hour TTL to reduce API calls
        ⚡ ROBUSTNESS: 10-second timeout with retry logic

        Args:
            symbol: Stock symbol (e.g., "AAPL", "0050.TW", "BTC-USD")
            days: Number of days of historical data

        Returns:
            List of historical data points
        """
        try:
            import warnings
            import yfinance as yf
            import pandas as pd
            # yfinance turns its own deprecation warnings on when imported; they were half the log.
            warnings.filterwarnings("ignore", category=DeprecationWarning, module="yfinance.*")

            # Check in-memory cache first
            cache_key = (
                f"yahoo_market_data:{symbol}:{days}d:"
                f"{business_today().strftime('%Y-%m-%d')}"
            )
            cached_data = _sym_cache_get(cache_key)

            if cached_data is not None:
                logger.debug(f"✅ Yahoo cache HIT for {symbol} (0 API calls)")
                return cached_data

            logger.debug(f"📥 Fetching Yahoo Finance data for {symbol}")

            # ⚡ FIX: Add timeout wrapper with retry logic
            max_retries = 3
            retry_delays = [1, 2, 4]  # Exponential backoff: 1s, 2s, 4s

            # Use start/end dates for reliable long-range fetches.
            # yfinance's period= only accepts specific strings (1d,5d,1mo,3mo,6mo,1y,2y,5y,max)
            # and silently truncates arbitrary Nd values like "365d" to ~90 days.
            from datetime import date as _date, timedelta as _td
            _end = business_today()
            _start = _end - _td(days=days)

            for attempt in range(max_retries):
                try:
                    # Wrap in asyncio.wait_for to add timeout
                    hist = await asyncio.wait_for(
                        asyncio.to_thread(
                            lambda: yf.Ticker(symbol).history(
                                start=_start.isoformat(),
                                end=(_end + _td(days=1)).isoformat(),  # end is exclusive in yfinance
                                # The market price (adjusted for splits only). The default
                                # also lowers every close before an ex-dividend day, so rows
                                # stored on different days would be on different bases.
                                auto_adjust=False,
                            )
                        ),
                        timeout=15.0  # slightly longer for large date ranges
                    )

                    if hist.empty:
                        logger.warning(f"No historical data found for {symbol}")
                        return []

                    historical_data = []
                    for date_idx, row in hist.iterrows():
                        # ⚡ VALIDATION: Skip rows with NaN values
                        if any(pd.isna(val) for val in [row["Open"], row["High"], row["Low"], row["Close"]]):
                            logger.warning(f"⚠️ Skipping row with NaN for {symbol} on {date_idx}")
                            continue

                        historical_data.append(
                            {
                                "date": date_idx.isoformat(),
                                "open": float(row["Open"]),
                                "high": float(row["High"]),
                                "low": float(row["Low"]),
                                "close": float(row["Close"]),
                                "volume": int(row["Volume"]) if not pd.isna(row["Volume"]) else 0,
                                "source": "yahoo",
                            }
                        )

                    if historical_data:
                        logger.info(
                            f"Yahoo Finance: Retrieved {len(historical_data)} data points for {symbol}"
                        )

                        # Cache for 1 hour (in-memory)
                        _sym_cache_set(cache_key, historical_data, 3600)

                        return historical_data
                    else:
                        logger.warning(f"No valid data after filtering NaN for {symbol}")
                        return []

                except asyncio.TimeoutError:
                    if attempt < max_retries - 1:
                        delay = retry_delays[attempt]
                        logger.warning(
                            f"⏱️ Yahoo API timeout for {symbol} (attempt {attempt + 1}/{max_retries}), "
                            f"retrying in {delay}s..."
                        )
                        await asyncio.sleep(delay)
                    else:
                        logger.error(f"❌ Yahoo API timeout for {symbol} after {max_retries} attempts")
                        return []

                except Exception as e:
                    if attempt < max_retries - 1:
                        delay = retry_delays[attempt]
                        logger.warning(
                            f"⚠️ Yahoo API error for {symbol}: {str(e)} "
                            f"(attempt {attempt + 1}/{max_retries}), retrying in {delay}s..."
                        )
                        await asyncio.sleep(delay)
                    else:
                        logger.error(
                            f"❌ Yahoo API error for {symbol} after {max_retries} attempts: {str(e)}"
                        )
                        return []

            return []

        except ImportError:
            logger.error("yfinance package not installed")
            return []
        except Exception as e:
            logger.error(f"Yahoo Finance error for {symbol}: {str(e)}")
            return []

    async def get_current_price(self, symbol: str, market: str) -> Optional[Decimal]:
        """
        Get current price for a symbol

        ⚡ PERFORMANCE: Uses cached historical data, only fetches 5 days to minimize API calls
        Falls back to real-time fetch if historical data unavailable

        Args:
            symbol: Stock symbol
            market: Market type

        Returns:
            Current price as Decimal or None
        """
        # Skip API calls for cash/non-tradeable symbols
        if symbol.startswith(("CASH-", "EMERGENCY-", "CPF-", "TWD-", "USD-", "SGD-")):
            logger.debug(f"Skipping price fetch for cash symbol: {symbol}")
            return None

        logger.debug(f"Fetching current price: {symbol} ({market})")

        try:
            # PRIMARY: authoritative real-time / last-traded quote.
            # The "current price" must NOT be derived from the last row of the
            # daily OHLC history — that frame lags the live market. Its most
            # recent row is frequently the *previous* session's close (or a NaN
            # placeholder for the current day that we skip), which would surface
            # a stale price on the portfolio page — e.g. showing 0050 at
            # yesterday's 104.45 instead of today's actual 107.80.
            realtime = await self._get_realtime_price(symbol, market)
            if realtime is not None and realtime.is_finite() and realtime > 0:
                logger.debug(
                    f"✅ Current price for {symbol}: {realtime} (real-time quote)"
                )
                return realtime

            # FALLBACK: most recent close from historical data. Only used when no
            # live quote is available; it can lag the live market by a session.
            historical = await self.get_historical_data(symbol, market, days=5, official_first=False)
            if historical and len(historical) > 0:
                latest = historical[-1]
                price = Decimal(str(latest.get("close", 0)))
                if price.is_finite() and price > 0:
                    logger.debug(
                        f"📉 Current price for {symbol}: {price} "
                        f"(historical fallback: {latest.get('date', 'unknown')})"
                    )
                    return price

            logger.warning(f"No price data available for {symbol} from any provider")
            return None

        except Exception as e:
            logger.error(f"Error fetching current price for {symbol}: {str(e)}")
            return None

    async def _get_twse_historical(
        self, symbol: str, days: int, complete_only: bool = False
    ) -> List[Dict[str, Any]]:
        """Daily bars straight from the exchanges: TWSE (上市), else TPEx (上櫃).

        Their per-stock month reports are free, unauthenticated and complete — the
        reference the commercial feeds are derived from. Served one calendar month
        per request and throttled, so a long backfill goes elsewhere first.

        `complete_only`: nothing rather than a window with a month that failed to
        load, for a caller with another provider to ask.

        shortcut: prices as traded, so days before a share split keep the old scale
        (Yahoo's are split-adjusted); refetch the symbol from Yahoo when one splits.
        """
        stock_no = to_bare_tw_symbol(symbol)
        if not is_tw_code(stock_no):
            return []

        cache_key = f"twse_hist:{stock_no}:{days}"
        cached = _sym_cache_get(cache_key)
        if cached is not None:
            return cached

        today = business_today()
        start = today - timedelta(days=days)

        # Newest month first, one request each. Whichever exchange answered is asked
        # first for the rest, and two months neither knows end the walk: a code no
        # exchange lists, or one from before the listing.
        rows: Dict[str, Dict[str, Any]] = {}
        exchanges = [("twse", self._fetch_twse_month), ("tpex", self._fetch_tpex_month)]
        failed = False
        empty = 0
        month = today.replace(day=1)
        while month >= start.replace(day=1) and empty < 2:
            payload: List[List[str]] = []
            source = ""
            for source, fetch in exchanges:
                fetched = await fetch(stock_no, month)
                failed = failed or fetched is None
                payload = fetched or []
                if payload:
                    exchanges.sort(key=lambda e, found=source: e[0] != found)
                    break
            empty = 0 if payload else empty + 1
            for row in payload:
                parsed = _parse_twse_row(row)
                if parsed and parsed["date"] >= start.isoformat():
                    parsed["source"] = source
                    if source == "tpex" and parsed["volume"] is not None:
                        parsed["volume"] *= 1000  # TPEx counts lots (張)
                    rows[parsed["date"]] = parsed
            month = (month - timedelta(days=1)).replace(day=1)

        if failed and complete_only:
            return []
        result = [rows[k] for k in sorted(rows)]
        if result and not failed:
            # Settled daily bars; a short TTL is enough to spare the exchange
            # repeat calls inside one backfill run.
            _sym_cache_set(cache_key, result, 1800)
        return result

    async def _fetch_twse_month(
        self, stock_no: str, month: "date_cls"
    ) -> Optional[List[List[str]]]:
        """One month of STOCK_DAY rows; None if the request failed."""
        body = await self._fetch_official(
            "https://www.twse.com.tw/exchangeReport/STOCK_DAY"
            f"?response=json&date={month.strftime('%Y%m%d')}&stockNo={stock_no}"
        )
        if body is None:
            return None
        return (body.get("data") or []) if body.get("stat") == "OK" else []

    async def _fetch_tpex_month(
        self, stock_no: str, month: "date_cls"
    ) -> Optional[List[List[str]]]:
        """One month of TPEx tradingStock rows; None if the request failed."""
        body = await self._fetch_official(
            "https://www.tpex.org.tw/www/zh-tw/afterTrading/tradingStock"
            f"?code={stock_no}&date={month.strftime('%Y/%m/%d')}&response=json"
        )
        if body is None:
            return None
        tables = body.get("tables") or [{}]
        return tables[0].get("data") or []

    async def _fetch_official(self, url: str) -> Optional[Dict[str, Any]]:
        """One paced exchange request; None on any failure."""
        import json
        import urllib.request

        def _fetch() -> Dict[str, Any]:
            req = urllib.request.Request(url, headers={"User-Agent": TWSE_USER_AGENT})
            with urllib.request.urlopen(req, timeout=20) as resp:
                body = json.load(resp)
            return body if isinstance(body, dict) else None

        async with _official_request_lock:
            try:
                return await asyncio.wait_for(asyncio.to_thread(_fetch), timeout=25.0)
            except asyncio.TimeoutError:
                logger.warning(f"⏱️ Exchange timeout: {url}")
            except Exception as e:
                logger.warning(f"Exchange fetch failed: {url}: {e}")
            finally:
                # TWSE throttles hard (roughly 3 requests / 5s).
                await asyncio.sleep(TWSE_REQUEST_INTERVAL_SECONDS)
        return None

    async def get_us_exchange(self, symbol: str) -> Optional[str]:
        """NASDAQ or NYSE for a US listing, from Yahoo's exchange code; None if unknown.

        The add-holding form only offers those names, and the quote used to answer
        "NASDAQ/NYSE" for every US symbol, which matched no option: the field went
        blank and the form refused to save a US stock until one was picked.
        """
        key = f"yahoo_exchange:{symbol.upper()}"
        cached = _sym_cache_get(key)
        if cached is not None:
            return cached or None

        def _fetch():
            import warnings

            import yfinance as yf

            warnings.filterwarnings("ignore", module="yfinance.*")
            try:
                return yf.Ticker(symbol).fast_info["exchange"]
            except Exception:
                return None

        try:
            code = await asyncio.wait_for(asyncio.to_thread(_fetch), timeout=5.0)
        except Exception:
            code = None
        exchange = US_EXCHANGE_BY_YAHOO_CODE.get((code or "").upper())
        # Listings do not move between exchanges: a day is plenty; misses retry sooner.
        _sym_cache_set(key, exchange or "", 86400 if exchange else 600)
        return exchange

    async def get_previous_close(self, symbol: str, market: str) -> Optional[Decimal]:
        """Previous session's close as the *provider* reports it.

        This is what public quotes compare against, and it is deliberately not
        derived from our own ``historical_prices`` table: that table is only as
        complete as the nightly sync, and a single missing session silently
        turns "today's change" into a multi-day one (0050 on 2026-08-14 read
        +1.14% against a 2-day-old close instead of -0.28%). Both providers were
        missing the 2026-08-13 bar for that ETF while the live quote carried the
        correct previous close all along.

        Populated as a side effect of the Yahoo live-quote fetch — one
        ``fast_info`` round-trip yields price and previous close together — so a
        warm price cache usually means this costs nothing.
        """
        if symbol.startswith(("CASH-", "EMERGENCY-", "CPF-", "TWD-", "USD-", "SGD-")):
            return None

        if not self.enable_yahoo:
            return None

        yahoo_symbol = (
            to_yahoo_tw_symbol(symbol) if (market or "").upper() == "TW" else symbol
        )
        cache_key = f"yahoo_prev_close:{yahoo_symbol}"

        cached = _sym_cache_get(cache_key)
        if cached is not None:
            return cached

        # Cache miss: the live-price fetch is what fills this cache.
        await self._get_yahoo_current_price(yahoo_symbol)
        return _sym_cache_get(cache_key)

    async def _get_realtime_price(
        self, symbol: str, market: str
    ) -> Optional[Decimal]:
        """
        Fetch the latest real-time (last-traded / intraday) price for a symbol.

        This is the authoritative source for a holding's *current* price and is
        intentionally separate from the daily history frame (see get_current_price
        for why deriving current price from history[-1] surfaces stale values).

        Routes to the same providers as get_historical_data:
        - TW: the exchange's live quote → Yahoo
        - US: TradingView → Yahoo live quote
        - CRYPTO / other: Yahoo live quote
        """
        try:
            if market == "TW":
                price = await self._get_twse_live_price(symbol)
                if price is not None:
                    return price

                if self.enable_yahoo:
                    return await self._get_yahoo_current_price(
                        to_yahoo_tw_symbol(symbol)
                    )

            elif market in ["US", "NYSE", "NASDAQ"]:
                if self.enable_tradingview:
                    try:
                        price = await self._get_tradingview_current_price(symbol)
                        if price is not None and price.is_finite() and price > 0:
                            return price
                    except Exception as e:
                        logger.debug(f"TradingView fetch failed for {symbol}: {e}")

                if self.enable_yahoo:
                    return await self._get_yahoo_current_price(symbol)

            elif market == "CRYPTO":
                if self.enable_yahoo:
                    return await self._get_yahoo_current_price(symbol)

            else:
                if self.enable_yahoo:
                    return await self._get_yahoo_current_price(symbol)

        except Exception as e:
            logger.debug(f"Real-time price fetch failed for {symbol}: {e}")

        return None

    async def _get_twse_live_price(self, symbol: str) -> Optional[Decimal]:
        """The last trade on TWSE or TPEx, or None (no trade today, or no answer)."""
        stock_no = to_bare_tw_symbol(symbol)
        if not is_tw_code(stock_no):
            return None
        if _sym_cache_get(f"twse_live:{stock_no}") is None:
            await self.prefetch_twse_quotes([stock_no])
        return _sym_cache_get(f"twse_live:{stock_no}") or None

    async def prefetch_twse_quotes(self, symbols: List[str], attempts: int = 1) -> None:
        """Quote many Taiwan codes in one exchange request, for a minute.

        A code without a trade is kept as 0, and so is every code when the page does
        not answer: the caller moves on to the next provider instead of asking again.
        Also keeps the previous close each carries, where get_previous_close looks.
        """
        import json
        import urllib.request

        codes = sorted({c for c in map(to_bare_tw_symbol, symbols) if is_tw_code(c)})
        # shortcut: 50 codes a request, one after another; ask in parallel past a few hundred.
        for start in range(0, len(codes), 50):
            batch = codes[start:start + 50]
            # Both exchanges, as nothing here says which lists a code; the other answers blank.
            url = TWSE_LIVE_URL + "%7C".join(f"{ex}_{c}.tw" for c in batch for ex in ("tse", "otc"))

            def _fetch(url: str = url) -> Dict[str, Dict[str, Any]]:
                req = urllib.request.Request(url, headers={"User-Agent": TWSE_USER_AGENT})
                with urllib.request.urlopen(req, timeout=TWSE_LIVE_TIMEOUT_SECONDS) as resp:
                    return {q.get("c"): q for q in json.load(resp).get("msgArray") or []}

            quotes: Dict[str, Dict[str, Any]] = {}
            for attempt in range(1, attempts + 1):
                if attempt > 1:
                    await asyncio.sleep(TWSE_REQUEST_INTERVAL_SECONDS)
                problem = "empty answer"
                try:
                    quotes = await asyncio.wait_for(asyncio.to_thread(_fetch), timeout=TWSE_LIVE_TIMEOUT_SECONDS)
                except Exception as e:
                    problem = type(e).__name__
                if quotes:
                    break
                logger.info(
                    f"No live exchange quotes for {len(batch)} codes (try {attempt} of {attempts}): {problem}"
                )
            for code in batch:
                quote = quotes.get(code, {})
                # "z" is blank between trades; "trade" then still holds the last one.
                price = _twse_number(quote.get("z")) or _twse_number((quote.get("trade") or {}).get("z")) or 0
                previous = _twse_number(quote.get("y"))
                _sym_cache_set(f"twse_live:{code}", Decimal(str(price)), 60)
                if price and previous and previous > 0:
                    _sym_cache_set(f"yahoo_prev_close:{to_yahoo_tw_symbol(code)}", Decimal(str(previous)), 3600)

    async def _get_yahoo_current_price(self, symbol: str) -> Optional[Decimal]:
        """
        Fetch the latest real-time / last-traded price from Yahoo Finance.

        Uses Yahoo's live quote (``fast_info.last_price``) rather than the last
        row of the daily OHLC history. The daily history frame lags the live
        market: its most recent row is frequently the previous session's close,
        or a NaN placeholder for the current day that _get_yahoo_historical
        drops — either of which makes "current price" stale (e.g. yesterday's
        104.45 instead of today's 107.80). Falls back to the latest available
        historical close only when the live quote is unavailable.
        """
        try:
            import warnings
            import math
            import yfinance as yf

            warnings.filterwarnings("ignore", category=DeprecationWarning, module="yfinance.*")

            cache_key = f"yahoo_rt_price:{symbol}"
            cached = _sym_cache_get(cache_key)
            if cached is not None:
                return cached

            def _fetch_quote():
                fi = yf.Ticker(symbol).fast_info
                # fast_info supports both mapping and attribute access depending
                # on the yfinance version — try both.
                def _field(*keys):
                    for key in keys:
                        try:
                            val = fi[key]
                        except Exception:
                            try:
                                val = getattr(fi, key)
                            except Exception:
                                val = None
                        if val is not None:
                            return val
                    return None

                # One fast_info round-trip yields both. The previous close is the
                # provider's own, which is what public quotes show — deriving it
                # from our historical table instead makes the day change wrong
                # whenever that table is missing a session.
                return (
                    _field("last_price", "lastPrice"),
                    _field("previous_close", "previousClose"),
                )

            raw, raw_prev = await asyncio.wait_for(
                asyncio.to_thread(_fetch_quote), timeout=15.0
            )

            if raw_prev is not None:
                prev_val = float(raw_prev)
                if math.isfinite(prev_val) and prev_val > 0:
                    # Longer TTL than price: the previous close is fixed for the
                    # whole session, so this rarely needs a refetch.
                    _sym_cache_set(
                        f"yahoo_prev_close:{symbol}", Decimal(str(prev_val)), 3600
                    )

            if raw is not None:
                price_val = float(raw)
                if math.isfinite(price_val) and price_val > 0:
                    price = Decimal(str(price_val))
                    # Short TTL: current price changes intraday; the smart update
                    # gate (should_update_price) already limits how often we ask.
                    _sym_cache_set(cache_key, price, 600)  # 10 minutes
                    logger.info(f"✅ Yahoo live price for {symbol}: {price}")
                    return price

            # Fallback: latest available close from daily history.
            historical = await self._get_yahoo_historical(symbol, days=5)
            if historical and len(historical) > 0:
                price = Decimal(str(historical[-1]["close"]))
                logger.info(
                    f"📉 Yahoo current price for {symbol}: {price} "
                    f"(history fallback — no live quote)"
                )
                return price

            return None
        except asyncio.TimeoutError:
            logger.warning(f"⏱️ Yahoo live price timeout for {symbol}")
        except Exception as e:
            logger.debug(f"Yahoo current price fetch failed for {symbol}: {e}")
        return None

    async def _get_tradingview_current_price(self, symbol: str) -> Optional[Decimal]:
        """Fetch real-time price from TradingView"""
        try:
            from tradingview_ta import TA_Handler, Interval

            handler = TA_Handler(
                symbol=symbol,
                exchange="NASDAQ",
                screener="america",
                interval=Interval.INTERVAL_1_DAY,
            )

            analysis = handler.get_analysis()
            close_price = analysis.indicators.get("close")

            if close_price is not None:
                return Decimal(str(close_price))
        except Exception as e:
            logger.debug(f"TradingView current price fetch failed for {symbol}: {e}")
        return None

def get_market_data_service(
    tradingview_key: Optional[str] = None,
) -> MarketDataService:
    """
    Factory function to create market data service instance

    Args:
        tradingview_key: TradingView API key

    Returns:
        MarketDataService instance
    """
    from app.core.config import get_settings

    settings = get_settings()

    # Use provided tokens or fall back to settings
    tradingview_key = tradingview_key or getattr(settings, "TRADINGVIEW_API_KEY", None)

    return MarketDataService(
        tradingview_key=tradingview_key,
        enable_tradingview=True,
        enable_yahoo=True,
    )
