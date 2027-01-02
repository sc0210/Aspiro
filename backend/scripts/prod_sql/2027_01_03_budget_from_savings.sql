-- Idempotent prod DDL: monthly limits paid from savings (budgets.from_savings).
--
-- Flow (only if not applying via `aspiro update`, which runs the migration itself):
--   1. Back up the database.
--   2. After 2026_12_29_yearly_budgets, run:
--        docker exec -i aspiro-postgres psql -U aspiro_user -d aspiro_db -f - \
--          < backend/scripts/prod_sql/2027_01_03_budget_from_savings.sql
--   3. On the backend: alembic stamp head
-- Matches alembic/versions/2027_01_03_budget_from_savings.py exactly. No data changes.

BEGIN;
ALTER TABLE budgets ADD COLUMN IF NOT EXISTS from_savings BOOLEAN NOT NULL DEFAULT false;
COMMIT;
