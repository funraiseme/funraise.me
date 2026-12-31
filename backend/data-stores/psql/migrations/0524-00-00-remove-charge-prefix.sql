-- migration-mode: online
-- The entry page index also covers lookups by charge alone.
DROP INDEX CONCURRENTLY IF EXISTS idx_payment_entries__charge_id;
