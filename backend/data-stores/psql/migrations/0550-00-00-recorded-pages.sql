-- migration-mode: online
-- IDs disambiguate rows sharing the same transaction timestamp.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_payment_entries__recorded_at_id
  ON payment_entries (recorded_at, id);
