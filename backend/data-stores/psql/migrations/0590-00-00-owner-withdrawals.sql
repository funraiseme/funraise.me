-- migration-mode: online
-- A donor's history spans all their cards. Seek by withdrawal ID without sorting by card.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_revoked_pledges__owner_user_id_id
  ON revoked_pledges (owner_user_id, id);
