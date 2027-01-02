"""Budget rows and the ledger rows they are measured against."""

from datetime import date
from typing import List, Optional
from uuid import UUID

from sqlalchemy import String, and_, cast, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.common.base_repository import BaseRepository
from app.modules.transactions.models import Transaction, TransactionCategory, TransactionType
from app.modules.transactions.repositories import TransactionRepository

from .models import Budget


class BudgetRepository(BaseRepository[Budget]):
    def __init__(self, db: AsyncSession):
        super().__init__(db, Budget)

    async def for_user(self, user_id: UUID) -> List[Budget]:
        return list((await self.db.execute(
            select(Budget).where(Budget.user_id == user_id)
            .order_by(Budget.is_priority.desc(), Budget.created_at, Budget.id)
        )).scalars().all())

    async def owned(self, user_id: UUID, budget_id: UUID) -> Optional[Budget]:
        return (await self.db.execute(
            select(Budget).where(Budget.id == budget_id, Budget.user_id == user_id)
        )).scalar_one_or_none()

    async def first_day(self, user_id: UUID) -> Optional[date]:
        return await self.db.scalar(
            select(func.min(Transaction.transaction_date)).where(*TransactionRepository.counted_conditions(user_id)))

    async def _rows(self, user_id: UUID, *conditions):
        return (await self.db.execute(
            select(Transaction.transaction_date.label("day"), Transaction.type, Transaction.amount,
                   Transaction.currency, TransactionCategory.name.label("category"),
                   Transaction.subcategory, Transaction.tags, Transaction.description, Transaction.loan_id,
                   TransactionRepository.principal_part().label("principal"))
            .outerjoin(TransactionCategory, TransactionCategory.id == Transaction.category_id)
            .where(*TransactionRepository.counted_conditions(user_id), *conditions)
        )).all()

    async def living(self, user_id: UUID, start: date, end: date, *, tagged_before: bool):
        """Living costs from start to end; with ``tagged_before``, also every earlier row that has a tag."""
        in_range = Transaction.transaction_date.between(start, end)
        if tagged_before:
            tags = cast(Transaction.tags, String)
            in_range = or_(in_range, and_(
                Transaction.transaction_date < start, Transaction.tags.isnot(None), tags.notin_(["[]", "null"])))
        return await self._rows(user_id, TransactionRepository.living_expense(), in_range)

    async def income(self, user_id: UUID, start: date, end: date):
        return await self._rows(
            user_id, TransactionRepository.own_income(), Transaction.transaction_date.between(start, end))

    async def new_money(self, user_id: UUID, start: date, end: date):
        """Income earned and given (TransactionRepository.new_money)."""
        return await self._rows(
            user_id, TransactionRepository.new_money(), Transaction.transaction_date.between(start, end))

    async def purchases(self, user_id: UUID, start: date, end: date):
        """Holdings bought, as the month review counts them (TransactionRepository.investment_purchase)."""
        return await self._rows(
            user_id, TransactionRepository.investment_purchase(), Transaction.transaction_date.between(start, end))

    async def investing(self, user_id: UUID, start: date, end: date):
        """What was paid for investments and what sales brought back. Not by holding_id:
        cash parked in Emergency as a holding has one, and a sale's proceeds do not."""
        return await self._rows(
            user_id, Transaction.transaction_date.between(start, end),
            or_(TransactionRepository.sale_proceeds(),
                and_(Transaction.type == TransactionType.EXPENSE, TransactionCategory.name == TransactionRepository.PURCHASE_CATEGORY)))
