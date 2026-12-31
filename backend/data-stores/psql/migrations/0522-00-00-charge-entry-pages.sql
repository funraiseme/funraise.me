-- migration-mode: online
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_payment_entries__charge_pages
  ON payment_entries (charge_id, id);
