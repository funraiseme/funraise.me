-- migration-mode: online
-- Active promises use the existing idx_card_pledges__followed_feed timestamp prefix.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_revoked_pledges__pledged_at ON revoked_pledges (pledged_at);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_revoked_pledges__revoked_at ON revoked_pledges (revoked_at);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_payment_entries__recorded_at ON payment_entries (recorded_at);
