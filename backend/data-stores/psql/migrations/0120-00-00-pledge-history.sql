CREATE INDEX IF NOT EXISTS idx_card_pledges__owner_history
  ON card_pledges (owner_id, pledged_at, petition_id, charity_id);
