-- migration-mode: online
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_admin_decision_events__record_key_decision
  ON admin_decision_events (record_key, decision);
