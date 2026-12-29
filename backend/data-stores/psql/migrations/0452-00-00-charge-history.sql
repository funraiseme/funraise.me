-- migration-mode: online
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_payment_charges__owner_user_id_petition_id_charity_id
  ON payment_charges (owner_user_id, petition_id, charity_id);
