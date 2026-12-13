-- Idempotent prod DDL: a transaction may read 0 (a split's payer row).
--
-- Flow (only if not applying via `aspiro update`, which runs the migration itself):
--   1. Back up the database.
--   2. After 2026_12_12_finance_report_email, run:
--        docker exec -i aspiro-postgres psql -U aspiro_user -d aspiro_db -f - \
--          < backend/scripts/prod_sql/2026_12_13_split_zero_payer_row.sql
--   3. On the backend: alembic stamp head
-- Matches alembic/versions/2026_12_13_split_zero_payer_row.py exactly. Rerunning
-- replaces the constraint with the same one. No data changes.

BEGIN;
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS check_positive_amount;
ALTER TABLE transactions ADD CONSTRAINT check_positive_amount
    CHECK (amount >= 0);
COMMIT;
