-- migration-mode: online
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_card_pledges__charity_pages
  ON card_pledges (charity_id, petition_id, owner_user_id);
