"""
The rates endpoint must not invent a rate it could not fetch.

It used to write `rates[currency] = 1.0` when a pair failed to resolve. That is
not a fallback — it is the claim that one US dollar is one New Taiwan dollar,
returned in the same shape as a real rate and indistinguishable from one. A
caller converting a USD position with it understates the holding roughly
31-fold, and nothing in the payload says anything is wrong.
"""

import pytest


class TestExchangeRatesEndpoint:
    def test_unresolvable_rates_are_omitted_not_reported_as_parity(
        self, client, monkeypatch
    ):
        """A pair that cannot be priced is named in `unavailable`, not faked."""
        # The handler does `from app.utils.exchange_rate_service import
        # get_exchange_rate_service` inside the function, so it must be patched
        # where it is defined, not on the router module.
        from app.utils import exchange_rate_service as ers

        class NoRates:
            async def prefetch(self, frm, to):
                pass

            async def get_exchange_rate(self, frm, to, force_refresh=False):
                # USD resolves; everything else fails to price.
                return None

        monkeypatch.setattr(ers, "get_exchange_rate_service", lambda session: NoRates())

        body = client.get("/api/v1/portfolio/exchange-rates?base_currency=TWD").json()
        assert body["success"] is True
        data = body["data"]

        # The base is legitimately 1.0; nothing else may claim parity.
        assert data["rates"].get("TWD") == 1.0
        for code, rate in data["rates"].items():
            if code != "TWD":
                assert rate != 1.0, f"{code} reported parity with TWD"

        # And the failures are named rather than silently missing.
        assert set(data["unavailable"]) >= {"USD", "EUR", "JPY"}

    def test_resolved_rates_are_returned_and_not_listed_unavailable(
        self, client, monkeypatch
    ):
        from decimal import Decimal
        from app.utils import exchange_rate_service as ers

        class FixedRates:
            async def prefetch(self, frm, to):
                pass

            async def get_exchange_rate(self, frm, to, force_refresh=False):
                return Decimal("31.5") if frm == "USD" else None

        monkeypatch.setattr(ers, "get_exchange_rate_service", lambda session: FixedRates())

        data = client.get(
            "/api/v1/portfolio/exchange-rates?base_currency=TWD"
        ).json()["data"]

        assert data["rates"]["USD"] == pytest.approx(31.5)
        assert "USD" not in data["unavailable"]


class TestPrefetch:
    """A cold cache must cost one round trip, not one per pair, and no extra DB connections."""

    @pytest.mark.asyncio
    async def test_cold_pairs_are_fetched_together_and_cached(self, monkeypatch):
        import asyncio
        from decimal import Decimal
        from app.utils import exchange_rate_service as ers

        ers._cache.clear()
        live, peak, saved, calls = [0], [0], [], []
        svc = ers.ExchangeRateService(db_session=None)

        async def no_db_rate(frm, to):
            return None

        async def fetch(base):
            calls.append(base)
            live[0] += 1
            peak[0] = max(peak[0], live[0])
            await asyncio.sleep(0.02)
            live[0] -= 1
            return None if base == "JPY" else {"TWD": 30.0}

        async def save(frm, to, rate):
            saved.append(frm)

        monkeypatch.setattr(svc, "_get_from_db_cache", no_db_rate)
        monkeypatch.setattr(svc, "_fetch_rates", fetch)
        monkeypatch.setattr(svc, "_save_to_db_cache", save)

        await svc.prefetch(["TWD", "USD", "EUR", "JPY"], "TWD")

        assert peak[0] == 3  # USD, EUR and JPY in flight at once; TWD is the base
        assert sorted(saved) == ["EUR", "USD"]
        assert ers._mem_get("exchange_rate:USD:TWD") == Decimal("30.0")
        # JPY failed: it gets the estimate get_exchange_rate would give, not a second fetch.
        table = Decimal(str(svc._get_fallback_rates("JPY")["TWD"]))
        assert ers._mem_get("exchange_rate:JPY:TWD") == table
        assert await svc.get_exchange_rate("JPY", "TWD") == table
        assert calls.count("JPY") == 1

        # Warm now: nothing is fetched again.
        await svc.prefetch(["USD", "EUR"], "TWD")
        assert sorted(saved) == ["EUR", "USD"]
        ers._cache.clear()
