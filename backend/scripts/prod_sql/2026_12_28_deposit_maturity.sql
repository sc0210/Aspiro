-- Idempotent prod DDL: the day a fixed deposit matures (transactions.matures_on).
--
-- Flow (only if not applying via `aspiro update`, which runs the migration itself):
--   1. Back up the database.
--   2. After 2026_12_27_budgets, run:
--        docker exec -i aspiro-postgres psql -U aspiro_user -d aspiro_db -f - \
--          < backend/scripts/prod_sql/2026_12_28_deposit_maturity.sql
--   3. On the backend: alembic stamp head
-- Matches alembic/versions/2026_12_28_deposit_maturity.py exactly. No data changes.

BEGIN;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS matures_on DATE;
CREATE INDEX IF NOT EXISTS idx_transactions_matures_on
    ON transactions (matures_on) WHERE matures_on IS NOT NULL;
COMMIT;
