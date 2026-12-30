-- migration-mode: online
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_payment_charges__petition_id_id
  ON payment_charges (petition_id, id);
