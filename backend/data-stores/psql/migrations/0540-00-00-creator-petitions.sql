-- migration-mode: online
-- Walk one creator's petitions in keyset order without scanning unrelated authors or discussions.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_posts__creator_petitions
  ON posts (author_user_id, id) WHERE type = 'petition';
