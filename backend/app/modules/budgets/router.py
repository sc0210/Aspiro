"""
Budget endpoints. All require a signed-in user; demo mode is client-side.

  GET    /budgets       → the plan against this month
  POST   /budgets       → add a line (income and invest: set the one there is)
  PUT    /budgets/{id}  → change a line
  DELETE /budgets/{id}  → remove a line
"""

from uuid import UUID

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.common.schemas import ApiResponse
from app.core.database import get_db
from app.modules.users.dependencies import CurrentUser

from .schemas import BudgetLine, BudgetOverview, BudgetWrite
from .service import BudgetService

router = APIRouter()


@router.get("/", response_model=ApiResponse[BudgetOverview])
async def get_overview(current_user: CurrentUser, db: AsyncSession = Depends(get_db)):
    """The plan against this month, with what a usual month looks like."""
    return ApiResponse.success_response(data=await BudgetService(db).overview(current_user.id))


@router.post("/", response_model=ApiResponse[BudgetLine], status_code=status.HTTP_201_CREATED)
async def create_budget(body: BudgetWrite, current_user: CurrentUser, db: AsyncSession = Depends(get_db)):
    return ApiResponse.success_response(
        data=BudgetLine.model_validate(await BudgetService(db).save(current_user.id, body)))


@router.put("/{budget_id}", response_model=ApiResponse[BudgetLine])
async def update_budget(
    budget_id: UUID, body: BudgetWrite, current_user: CurrentUser, db: AsyncSession = Depends(get_db)
):
    return ApiResponse.success_response(
        data=BudgetLine.model_validate(await BudgetService(db).save(current_user.id, body, budget_id)))


@router.delete("/{budget_id}", response_model=ApiResponse[None])
async def delete_budget(budget_id: UUID, current_user: CurrentUser, db: AsyncSession = Depends(get_db)):
    await BudgetService(db).delete(current_user.id, budget_id)
    return ApiResponse.success_response(data=None, message="Budget removed")
