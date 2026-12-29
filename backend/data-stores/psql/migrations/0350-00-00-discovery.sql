-- migration-mode: online
-- Use the same language-neutral tokenization as public search. An English
-- dictionary would discard or stem terms differently for Spanish content.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_topics__search_name ON topics USING GIN (to_tsvector('simple'::regconfig, name));
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_posts__search_title ON posts USING GIN (to_tsvector('simple'::regconfig, title));
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_post_details__search_body ON post_details USING GIN (to_tsvector('simple'::regconfig, body));
