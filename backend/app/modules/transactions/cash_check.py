"""Does the cash on the books match the cash the user really has?

The user adds up their accounts; the difference (``gap``: what they have less what
the books say) points one way or the other, and only entries that would explain
that direction are offered:

    gap < 0  the books hold too much: a buy that never took its cash, an income
             recorded twice
    gap > 0  the books hold too little: an expense recorded twice
    either   one entry of exactly the gap, or of half of it on the wrong side
             (an expense typed as an income moves the books by twice its amount)

These are leads, never fixes: nothing here writes.
"""

import re
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import List, Optional, Tuple

from sqlalchemy import exists, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.modules.portfolio.models import PortfolioHolding, PortfolioTransaction
from app.utils.datetime_helpers import business_day_of, business_today
from app.utils.fx_sql import to_twd, twd_rates_for

from .models import Transaction, TransactionType, TransactionWalletType
from .repositories import TransactionRepository

ZERO = Decimal("0")
LOOKBACK_DAYS = 365
# Two entries of one amount this close may be one payment recorded twice.
REPEAT_DAYS = 3
# A buy is recorded from the trade and again from the bank, up to a week apart.
BUY_DAYS = 7
# Below this, equal amounts are fares and lunches, not mistakes worth a look.
REPEAT_MIN_TWD = Decimal("1000")
MAX_LEADS = 20
# One amount matching many entries points at none of them.
MAX_EXACT = 5
# Lots that are not bought with Life cash through the trade form.
NOT_TRADED = frozenset({"cash", "cpf", "lending"})

# "Buy 0050 ×100 @ 50.00 TWD", as the holding form writes it (×5e-05 for a tiny lot).
_BUY = re.compile(r"^Buy\s+(\S+)\s+[×x]([0-9]+(?:\.[0-9]+)?(?:e[+-]?[0-9]{1,3})?)\s+@", re.IGNORECASE)


@dataclass(frozen=True)
class Entry:
    id: str
    day: date
    type: str
    amount: Decimal  # TWD
    description: str


@dataclass(frozen=True)
class UnpaidBuy:
    holding_id: str
    symbol: str
    day: date
    cost: Decimal  # TWD, at today's rate
    # As the holding form words a buy, so the entry that fills the hole is recognised.
    description: str


@dataclass(frozen=True)
class CashCheck:
    life: Decimal
    emergency: Decimal
    # Cash entered as a holding rather than as a wallet entry.
    held: Decimal
    repeated: List[Tuple[Entry, Entry]]
    unpaid_buys: List[UnpaidBuy]
    exact: List[Entry]


def _bought(row) -> Optional[Tuple[str, Decimal]]:
    """The symbol and quantity a buy row names, or None."""
    match = _BUY.match(row.description or "")
    return (match.group(1).upper(), Decimal(match.group(2))) if match else None


def _sold(row) -> bool:
    return getattr(getattr(row, "category_obj", None), "name", None) == TransactionRepository.SALE_CATEGORY


def repeated_pairs(rows, twd, least: Decimal = REPEAT_MIN_TWD) -> list:
    """Pairs that look like one payment entered twice. ``rows`` in date order."""
    pairs, used = [], set()
    for i, first in enumerate(rows):
        if first.id in used or _sold(first):
            continue  # A sale across lots books one entry each, often of one amount.
        buy = _bought(first)
        for second in rows[i + 1:]:
            apart = (second.transaction_date - first.transaction_date).days
            if apart > BUY_DAYS:
                break
            if second.id in used or second.type != first.type:
                continue
            if first.holding_id and second.holding_id:
                continue  # Each written by a buy of its own, never typed twice.
            if buy:
                same = _bought(second) == buy
            else:
                same = (apart <= REPEAT_DAYS and not _bought(second)
                        and second.amount == first.amount and second.currency == first.currency
                        and twd(first) >= least)
            if same:
                pairs.append((first, second))
                used.update((first.id, second.id))
                break
    return pairs


def unpaid_lots(lots, rows) -> list:
    """Of ``lots`` no entry is linked to, those with no loose buy of the symbol nearby."""
    loose = [row for row in rows if row.holding_id is None and _bought(row)]
    unpaid = []
    for lot in lots:
        day = business_day_of(lot.purchase_date)
        near = [row for row in loose if _bought(row)[0] == lot.symbol.upper()
                and abs((row.transaction_date - day).days) <= BUY_DAYS]
        if near:
            # One entry pays for one lot.
            loose.remove(min(near, key=lambda row: abs((row.transaction_date - day).days)))
        else:
            unpaid.append(lot)
    return unpaid


async def _unpaid_buys(db: AsyncSession, user_id, since: date, counted, rows) -> List[UnpaidBuy]:
    """What was bought from ``since`` on without a cash entry, at what it cost then.

    Only lots still held: the closed ones include old imports later replaced.
    """
    # Lots from before the first entry were never paid for in this ledger.
    first_day = await db.scalar(select(func.min(Transaction.transaction_date)).where(*counted))
    if first_day is None:
        return []
    start = max(since, first_day)
    lots = (await db.execute(select(PortfolioHolding).where(
        PortfolioHolding.user_id == user_id, PortfolioHolding.is_active.is_(True),
        PortfolioHolding.type.notin_(sorted(NOT_TRADED)), PortfolioHolding.purchase_date.isnot(None),
        # Linked whatever day the entry carries.
        ~exists().where(Transaction.holding_id == PortfolioHolding.id, *counted),
    ).order_by(PortfolioHolding.purchase_date))).scalars().all()
    missing = unpaid_lots(
        [lot for lot in lots if business_day_of(lot.purchase_date) >= start],
        [row for row in rows if row.type == TransactionType.EXPENSE])
    # A lot shrinks as it is sold; its buy records keep what was paid.
    bought = {row[0]: row[1:] for row in (await db.execute(
        select(PortfolioTransaction.holding_id, func.sum(PortfolioTransaction.quantity),
               func.sum(PortfolioTransaction.total_amount))
        .where(PortfolioTransaction.holding_id.in_([lot.id for lot in missing]), PortfolioTransaction.type == "buy")
        .group_by(PortfolioTransaction.holding_id)
    )).all()}
    rates = await twd_rates_for(db, {lot.currency for lot in missing})
    buys = []
    for lot in missing:
        quantity, cost = Decimal(str(lot.quantity)), Decimal(str(lot.total_cost))
        if lot.id in bought and Decimal(str(bought[lot.id][0])) > quantity:
            quantity, cost = (Decimal(str(v)) for v in bought[lot.id])
        price = cost / quantity if quantity else cost
        buys.append(UnpaidBuy(
            str(lot.id), lot.symbol, business_day_of(lot.purchase_date), to_twd(cost, lot.currency, rates),
            # normalize drops trailing zeros, "f" keeps it free of exponents.
            f"Buy {lot.symbol} ×{quantity.normalize():f} @ {price:,.2f} {lot.currency}"))
    return buys


async def cash_check(
    db: AsyncSession, user_id, gap: Optional[Decimal] = None, since: Optional[date] = None
) -> CashCheck:
    """The cash on the books, and with a ``gap`` the entries that may explain it."""
    repo = TransactionRepository(db)
    balances = await repo.cash_balances_twd(user_id)
    cash_lots = (await db.execute(select(PortfolioHolding).where(
        PortfolioHolding.user_id == user_id, PortfolioHolding.is_active.is_(True),
        PortfolioHolding.type == "cash"))).scalars().all()
    rates = await twd_rates_for(db, {lot.currency for lot in cash_lots})
    book = dict(
        life=balances.get(TransactionWalletType.LIFE, ZERO),
        emergency=balances.get(TransactionWalletType.EMERGENCY, ZERO),
        held=sum((to_twd(lot.total_value, lot.currency, rates) for lot in cash_lots), ZERO),
    )
    if not gap:
        return CashCheck(**book, repeated=[], unpaid_buys=[], exact=[])

    since = since or business_today() - timedelta(days=LOOKBACK_DAYS)
    counted = repo.counted_conditions(user_id)
    rows = (await db.execute(
        select(Transaction).options(selectinload(Transaction.category_obj))
        # A lot bought on the first day may be paid for the week before.
        .where(*counted, Transaction.transaction_date >= since - timedelta(days=BUY_DAYS))
        .order_by(Transaction.transaction_date, Transaction.created_at, Transaction.id)
    )).scalars().all()
    rates = await twd_rates_for(db, {row.currency for row in rows})

    def twd(row) -> Decimal:
        return to_twd(row.amount, row.currency, rates)

    def entry(row) -> Entry:
        return Entry(str(row.id), row.transaction_date, row.type.value, twd(row), row.description or "")

    # What a wrong entry must be to move the books this way.
    side = TransactionType.INCOME if gap < 0 else TransactionType.EXPENSE
    size = abs(gap)
    suspects = [row for row in rows if row.type == side and row.transaction_date >= since
                and not repo.is_transfer_leg(row)]

    def off_by(amount: Decimal) -> Decimal:
        return abs(amount - size)

    pairs = sorted(repeated_pairs(suspects, twd, min(REPEAT_MIN_TWD, size)), key=lambda pair: off_by(twd(pair[1])))
    whole = {size.quantize(Decimal("1"), ROUND_HALF_UP), (size / 2).quantize(Decimal("1"), ROUND_HALF_UP)}
    listed = {row.id for pair in pairs for row in pair}
    exact = [row for row in reversed(suspects)
             if row.id not in listed and twd(row).quantize(Decimal("1"), ROUND_HALF_UP) in whole]

    unpaid = []
    if gap < 0:
        unpaid = sorted(await _unpaid_buys(db, user_id, since, counted, rows), key=lambda buy: off_by(buy.cost))

    return CashCheck(
        **book,
        repeated=[(entry(a), entry(b)) for a, b in pairs[:MAX_LEADS]],
        unpaid_buys=unpaid[:MAX_LEADS],
        exact=[entry(row) for row in exact[:MAX_EXACT]],
    )
