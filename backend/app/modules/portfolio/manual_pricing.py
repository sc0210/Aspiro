"""Which holdings carry a price the user sets, rather than one a feed fetches.

Price refresh leaves cash and lending positions alone, along with a few
bookkeeping symbols ("CASH", "USDT-LEND", "TWD-SAVINGS"): none of them has a
quote we fetch. Their price is whatever was last written, and until 2026-09-17
nothing let the user write it. A USD lending position earning interest sat at its
purchase price indefinitely.

Crypto is fetched only for the pairs in QUOTED_CRYPTO_PAIRS, and only on a lot
kept in USD. The quote is in USD, so a TWD lot would be mispriced; and a coin the
feed lacks would be left with no price and no way to type one.

This is the one rule both sides read. Price refresh uses it to skip these
holdings, and the holding editor uses it to decide whose price may be set by
hand. A manual price on a quoted holding would be overwritten by the next
refresh, which is why the editor refuses one.
"""

from typing import Optional

from .symbols import CRYPTO_ASSET_TYPES, QUOTED_CRYPTO_PAIRS

MANUALLY_PRICED_TYPES = frozenset({"cash", "crypto", "cryptocurrency", "lending"})

_MANUALLY_PRICED_SYMBOLS = frozenset(
    {"SAVINGS", "TWD-SAVINGS", "CPF-OA", "CRYPTO", "CASH", "EMERGENCY-FUND"}
)
_MANUALLY_PRICED_SUFFIXES = ("-SAVINGS", "-LEND")


def is_manually_priced(
    symbol: Optional[str], asset_type: Optional[str], currency: Optional[str]
) -> bool:
    """True when no price feed updates this holding, so the user's price stands.

    `price_update_service._feed_priced` is the same rule in SQL.
    """
    sym = (symbol or "").upper()
    kind = str(asset_type or "").lower()
    if kind in CRYPTO_ASSET_TYPES:
        return sym not in QUOTED_CRYPTO_PAIRS or (currency or "").upper() != "USD"
    if kind in MANUALLY_PRICED_TYPES:
        return True
    return sym in _MANUALLY_PRICED_SYMBOLS or sym.endswith(_MANUALLY_PRICED_SUFFIXES)
