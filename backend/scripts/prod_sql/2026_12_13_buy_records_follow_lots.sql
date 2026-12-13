-- Idempotent prod data fix: each unsold lot's buy records say what the lot says.
--
-- Run:
--   docker exec -i aspiro-postgres psql -U aspiro_user -d aspiro_db -v ON_ERROR_STOP=1 -f - \
--     < backend/scripts/prod_sql/2026_12_13_buy_records_follow_lots.sql
-- Data only: no Alembic revision, no stamp.
--
-- Why: until this change, editing a lot's quantity or cost restated its buy
-- record only for a goal's lot, so other lots kept the figures first entered.
-- Some older lots (imports, seeded accounts) have no buy record at all.
-- twr.py reads a sold-out lot's units back from its buy records, so on the
-- day such a lot sells out, its sale would land on another lot.
--
-- Scope: active, non-cash lots that no sale has touched, so the lot is the
-- whole purchase (a sell without a lot list rules out its whole symbol), and
-- outside any goal (goal lots already follow; their buy rate is tied to the
-- Life leg). Sold-from lots are left alone: what they first held is not
-- recorded anywhere else. Fixed: units or cost that differ (edits, rounding,
-- quantity and price swapped), and lots with no buy record at all.
-- A second run changes nothing.

BEGIN;

CREATE TEMP TABLE drift ON COMMIT DROP AS
WITH buys AS (
    SELECT holding_id, sum(quantity) AS q, sum(total_amount) AS amt, count(*) AS n
    FROM portfolio_transactions WHERE type = 'buy' GROUP BY holding_id
), touched AS (
    SELECT DISTINCT (json_array_elements_text(lot_ids))::uuid AS id
    FROM portfolio_transactions WHERE type = 'sell' AND json_typeof(lot_ids) = 'array'
), unlisted AS (
    -- Sells without a lot list (older ones): FIFO may have drawn on any lot of
    -- the symbol, so none of them counts as unsold.
    SELECT DISTINCT user_id, symbol FROM portfolio_transactions
    WHERE type = 'sell' AND (lot_ids IS NULL OR json_typeof(lot_ids) <> 'array')
)
SELECT h.id, h.quantity, h.average_cost, coalesce(b.q, 0) AS ledger_q, coalesce(b.n, 0) AS n
FROM portfolio_holdings h
LEFT JOIN buys b ON b.holding_id = h.id
WHERE h.is_active AND h.type <> 'cash' AND h.goal_id IS NULL AND h.quantity > 0
  AND h.id NOT IN (SELECT id FROM touched)
  AND h.id NOT IN (SELECT holding_id FROM portfolio_transactions WHERE type = 'sell' AND holding_id IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM unlisted u WHERE u.user_id = h.user_id AND u.symbol = h.symbol)
  -- Units differ, or the cost does (a cost-only edit); per-row rounding allowed.
  AND (b.q IS DISTINCT FROM h.quantity
       OR abs(b.amt - round(h.quantity * h.average_cost, 2)) > 0.01 * b.n);

SELECT count(*) AS lots_to_fix, count(*) FILTER (WHERE n = 0) AS without_buy_record FROM drift;

-- One buy record: it becomes the lot. Several (an aggregated top-up): units
-- scale together, the last taking the rounding, so they sum to the lot.
WITH ranked AS (
    SELECT t.id, d.quantity AS lot_q, d.average_cost, d.ledger_q, d.n,
           t.quantity AS old_q,
           row_number() OVER (PARTITION BY t.holding_id ORDER BY t.transaction_date, t.created_at, t.id) AS k,
           sum(round(t.quantity * d.quantity / d.ledger_q, 8)) OVER (
               PARTITION BY t.holding_id ORDER BY t.transaction_date, t.created_at, t.id
               ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS before_q
    FROM portfolio_transactions t JOIN drift d ON d.id = t.holding_id
    WHERE t.type = 'buy' AND d.ledger_q > 0
), restated AS (
    SELECT id, average_cost,
           CASE WHEN k = n THEN lot_q - coalesce(before_q, 0)
                ELSE round(old_q * lot_q / ledger_q, 8) END AS q
    FROM ranked
)
UPDATE portfolio_transactions t
SET quantity = r.q, price = r.average_cost, total_amount = round(r.q * r.average_cost, 2),
    updated_at = CURRENT_TIMESTAMP
FROM restated r WHERE t.id = r.id;

-- No buy record: write the one add_holding would have written.
INSERT INTO portfolio_transactions (
    id, portfolio_id, holding_id, user_id, type, symbol, exchange, quantity, price,
    total_amount, fees, taxes, currency, transaction_date, notes, item_metadata)
SELECT gen_random_uuid(), h.portfolio_id, h.id, h.user_id, 'buy', h.symbol, h.exchange,
       h.quantity, h.average_cost, round(h.quantity * h.average_cost, 2), 0, 0,
       coalesce(h.currency, 'TWD'), coalesce(h.purchase_date, h.created_at),
       'Buy record restored from the lot (2026-12-13)', '{}'::json
FROM portfolio_holdings h JOIN drift d ON d.id = h.id
WHERE d.n = 0;

-- Must be 0.
WITH buys AS (
    SELECT holding_id, sum(quantity) AS q, sum(total_amount) AS amt, count(*) AS n
    FROM portfolio_transactions WHERE type = 'buy' GROUP BY holding_id
)
SELECT count(*) AS still_drifting
FROM drift d LEFT JOIN buys b ON b.holding_id = d.id
WHERE b.q IS DISTINCT FROM d.quantity
   OR abs(b.amt - round(d.quantity * d.average_cost, 2)) > 0.01 * b.n;

COMMIT;
