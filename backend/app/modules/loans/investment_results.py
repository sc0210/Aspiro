"""What borrowing to invest has made or lost so far, loan by loan.

Nothing records which money paid for a purchase, so a loan is matched with what was
bought in the weeks after it was drawn, up to what it lent. The app says so beside
the figures. Recorded dividends name no holding, so they are left out.
"""

from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal
from typing import Dict, Iterable, List, Sequence
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.loans.models import DebtAccount
from app.modules.loans.repositories import LoanTransactionRepository
from app.modules.loans.schemas import LoanInvestmentResult
from app.modules.portfolio.daily_valuation import load_purchase_fx, purchase_day, sold_lots
from app.modules.portfolio.models import HoldingWalletType
from app.modules.portfolio.repositories import HoldingRepository, PortfolioRepository, TransactionRepository
from app.utils.exchange_rate_service import get_exchange_rate_service
from app.utils.fx_sql import to_twd, twd_rates_for

ZERO = Decimal("0")
# Long enough to invest a loan in a few trades, short enough to leave out the next month's own buying.
DAYS_TO_INVEST = 30
# More than this share of a loan, drawn the same day, is another loan being repaid.
MAX_FEE_SHARE = Decimal("0.05")


@dataclass(frozen=True)
class Lot:
    symbol: str
    bought: date
    cost: Decimal  # TWD, at the purchase day's rate
    value: Decimal  # TWD: today's worth, or what its sale brought in
    key: str = ""  # orders one day's purchases the same way every time


@dataclass
class Funded:
    invested: Decimal = ZERO
    value: Decimal = ZERO
    symbols: List[str] = field(default_factory=list)


def match_lots(loans: Sequence[tuple], lots: Iterable[Lot]) -> Dict[UUID, Funded]:
    """What each loan bought. `loans` is (id, start date, amount lent in TWD).

    Oldest loan and oldest purchase first. A purchase counts once: what one loan
    cannot cover is left for the next whose window it also falls in.
    """
    left = [[lot, lot.cost] for lot in sorted(lots, key=lambda l: (l.bought, l.key)) if lot.cost > 0]
    out: Dict[UUID, Funded] = {}
    for loan_id, start, lent in sorted(loans, key=lambda l: l[1]):
        funded = out[loan_id] = Funded()
        for item in left:
            lot, unpaid = item
            if not start <= lot.bought <= start + timedelta(days=DAYS_TO_INVEST):
                continue
            paid = min(unpaid, lent - funded.invested)
            if paid <= 0:
                continue
            item[1] -= paid
            funded.invested += paid
            funded.value += lot.value * paid / lot.cost
            if lot.symbol not in funded.symbols:
                funded.symbols.append(lot.symbol)
    return out


async def _lots(session: AsyncSession, user_id: UUID) -> List[Lot]:
    """Every lot in the Portfolio wallet, and every one sold from it, in TWD.

    Not what a goal paid for: that money was set aside before, so no loan bought it.
    """
    portfolios, _ = await PortfolioRepository(session).get_user_portfolios(user_id, limit=100, is_active=True)
    rows = []
    for portfolio in portfolios:
        lots = [lot for lot in await HoldingRepository(session).get_all_lots(portfolio.id, user_id)
                if lot.wallet_type == HoldingWalletType.PORTFOLIO and lot.goal_id is None and purchase_day(lot)]
        rows += [lot for lot in lots if lot.is_active]
        rows += sold_lots(lots, await TransactionRepository(session).get_trades(portfolio.id, user_id))
    rates = await twd_rates_for(session, {lot.currency for lot in rows})
    fx = await load_purchase_fx(session, get_exchange_rate_service(session), rows)

    def rate_on(currency, day):
        return fx.stored_rate(currency or "TWD", day) or to_twd(Decimal("1"), currency, rates)

    out = []
    for row in rows:
        quantity = Decimal(str(row.quantity or 0))
        cost = Decimal(str(row.average_cost or 0))
        sold_on = getattr(row, "sold_on", None)
        price = row.sale_price if sold_on else (row.current_price if row.current_price is not None else cost)
        now = rate_on(row.currency, sold_on) if sold_on else to_twd(Decimal("1"), row.currency, rates)
        bought = purchase_day(row)
        out.append(Lot(row.symbol, bought, quantity * cost * rate_on(row.currency, bought),
                       quantity * Decimal(str(price)) * now, str(row.id)))
    return out


async def investment_results(
    session: AsyncSession, user_id: UUID, loans: Sequence[DebtAccount]
) -> List[LoanInvestmentResult]:
    """One result per loan, in the order given."""
    if not loans:
        return []
    transactions = LoanTransactionRepository(session)
    interest = await transactions.interest_paid(user_id, [loan.id for loan in loans])
    fees = await transactions.unlinked_payments_on(user_id, {loan.start_date for loan in loans})
    rates = await twd_rates_for(
        session, {*(loan.currency for loan in loans), *(r.currency for r in interest), *(r.currency for r in fees)})

    paid: Dict[UUID, Decimal] = {}
    unknown = set()  # a payment without its split: an expense linked to the loan by hand
    for loan_id, currency, amount, rows, split in interest:
        paid[loan_id] = paid.get(loan_id, ZERO) + to_twd(amount or ZERO, currency, rates)
        if split < rows:
            unknown.add(loan_id)
    charged: Dict[date, Decimal] = {}
    for day, currency, amount in fees:
        charged[day] = charged.get(day, ZERO) + to_twd(amount, currency, rates)

    lent = {loan.id: to_twd(loan.principal_amount, loan.currency, rates) for loan in loans}
    funded = match_lots([(loan.id, loan.start_date, lent[loan.id]) for loan in loans], await _lots(session, user_id))

    results = []
    for loan in loans:
        got = funded[loan.id]
        fee = charged.pop(loan.start_date, ZERO)
        results.append(LoanInvestmentResult(
            loan_id=loan.id, symbols=got.symbols, invested=float(got.invested), gain=float(got.value - got.invested),
            interest_paid=None if loan.id in unknown or loan.id not in paid else float(paid[loan.id]),
            fees=float(fee) if fee <= lent[loan.id] * MAX_FEE_SHARE else 0))
    return results
