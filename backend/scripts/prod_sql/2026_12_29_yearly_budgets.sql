-- Idempotent prod DDL: yearly limits (budgets.kind may be 'year').
--
-- Flow (only if not applying via `aspiro update`, which runs the migration itself):
--   1. Back up the database.
--   2. After 2026_12_28_deposit_maturity, run:
--        docker exec -i aspiro-postgres psql -U aspiro_user -d aspiro_db -f - \
--          < backend/scripts/prod_sql/2026_12_29_yearly_budgets.sql
--   3. On the backend: alembic stamp head
-- Matches alembic/versions/2026_12_29_yearly_budgets.py exactly. No data changes.

BEGIN;
ALTER TABLE budgets DROP CONSTRAINT IF EXISTS budget_kind;
ALTER TABLE budgets ADD CONSTRAINT budget_kind
    CHECK (kind IN ('income', 'invest', 'month', 'year', 'total'));
COMMIT;
