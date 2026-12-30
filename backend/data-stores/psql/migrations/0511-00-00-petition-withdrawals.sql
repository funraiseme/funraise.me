-- migration-mode: online
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_revoked_pledges__petition_id_id
  ON revoked_pledges (petition_id, id);
