-- migration-mode: online
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_petition_deadlines__expires_at ON petition_deadlines (expires_at, petition_id);
