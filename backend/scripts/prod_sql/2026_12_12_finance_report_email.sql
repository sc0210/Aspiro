-- Idempotent prod DDL: opt-in switch for the emailed finance report.
--
-- Flow:
--   1. Back up the database.
--   2. After 2026_12_11_price_market_labels, run:
--        docker exec -i aspiro-postgres psql -U aspiro_user -d aspiro_db -f - \
--          < backend/scripts/prod_sql/2026_12_12_finance_report_email.sql
--   3. On the backend: alembic stamp head
-- Matches alembic/versions/2026_12_12_finance_report_email.py exactly.

ALTER TABLE notification_preferences
    ADD COLUMN IF NOT EXISTS finance_report_email BOOLEAN NOT NULL DEFAULT false;
