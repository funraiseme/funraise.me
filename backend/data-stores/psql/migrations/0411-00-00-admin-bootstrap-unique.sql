-- migration-mode: online
-- The append-only audit event doubles as the single database-wide bootstrap claim.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS uq_admin_decision_events__bootstrap_admin
  ON admin_decision_events (decision) WHERE decision = 'bootstrap_admin';
