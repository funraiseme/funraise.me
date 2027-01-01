-- migration-mode: online
-- The month page index also serves the timestamp range alone.
DROP INDEX CONCURRENTLY IF EXISTS idx_revoked_pledges__revoked_at;
