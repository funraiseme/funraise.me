-- migration-mode: online
-- Global reports and grant queues page by charity independently of petition.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_payment_charges__charity_id_id
  ON payment_charges (charity_id, id);
