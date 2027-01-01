-- migration-mode: online
-- IDs disambiguate rows sharing the same transaction timestamp.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_revoked_pledges__revoked_at_id
  ON revoked_pledges (revoked_at, id);
