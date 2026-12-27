-- Idempotent prod DDL: a user's spending plan.
--
-- `aspiro update` applies the Alembic migration itself. By hand instead:
--   1. Back up the database.
--   2. docker exec -i aspiro-postgres psql -U aspiro_user -d aspiro_db -f - \
--          < backend/scripts/prod_sql/2026_12_27_budgets.sql
--   3. On the backend: alembic stamp head
-- Matches alembic/versions/2026_12_27_budgets.py exactly.

CREATE TABLE IF NOT EXISTS budgets (
    id          UUID PRIMARY KEY,
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind        VARCHAR(10) NOT NULL,
    name        VARCHAR(60) NOT NULL DEFAULT '',
    amount      NUMERIC(15, 2) NOT NULL,
    category    VARCHAR(100),
    subcategory VARCHAR(100),
    tag         VARCHAR(50),
    is_priority BOOLEAN NOT NULL DEFAULT false,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT budget_kind CHECK (kind IN ('income', 'invest', 'month', 'total')),
    CONSTRAINT budget_positive_amount CHECK (amount > 0)
);
CREATE INDEX IF NOT EXISTS idx_budgets_user ON budgets (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_budgets_one_per_user ON budgets (user_id, kind)
    WHERE kind IN ('income', 'invest');

ALTER TABLE public.budgets ENABLE ROW LEVEL SECURITY;
