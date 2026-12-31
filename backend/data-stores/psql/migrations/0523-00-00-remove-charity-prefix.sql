-- migration-mode: online
-- The charity page index also covers lookups by charity alone.
DROP INDEX CONCURRENTLY IF EXISTS idx_petition_charities__charity_id;
