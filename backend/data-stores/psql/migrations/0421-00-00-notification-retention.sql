-- migration-mode: online
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_user_notifications__read_at_id
  ON user_notifications (read_at, id) WHERE read_at IS NOT NULL;
