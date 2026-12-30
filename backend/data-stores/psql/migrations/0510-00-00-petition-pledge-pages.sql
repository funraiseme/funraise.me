-- migration-mode: online
-- Count a supporter once even when their pledges straddle two keyset pages.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_card_pledges__petition_supporters
  ON card_pledges (petition_id, owner_user_id, charity_id);
