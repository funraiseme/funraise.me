-- migration-mode: online
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS uq_payment_charges__current
  ON payment_charges (owner_user_id, petition_id, charity_id) WHERE state <> 'replaced';
