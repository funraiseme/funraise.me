-- migration-mode: online
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_petition_charities__charity_pages
  ON petition_charities (charity_id, petition_id);
