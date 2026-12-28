PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member','moderator','staff','admin'))
) STRICT;

CREATE TABLE IF NOT EXISTS completion_permissions (
  role TEXT PRIMARY KEY CHECK (role IN ('moderator','staff','admin')),
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  updated_by TEXT REFERENCES users(id)
) STRICT;

INSERT OR IGNORE INTO completion_permissions (role, enabled)
VALUES ('moderator', 0), ('staff', 0), ('admin', 1);

CREATE TABLE IF NOT EXISTS petitions (
  id TEXT PRIMARY KEY,
  requested_action TEXT NOT NULL,
  charity_id TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS completions (
  petition_id TEXT PRIMARY KEY REFERENCES petitions(id),
  approved_by TEXT NOT NULL REFERENCES users(id),
  evidence TEXT NOT NULL CHECK (length(trim(evidence)) > 0),
  approved_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE TABLE IF NOT EXISTS collection_outbox (
  petition_id TEXT PRIMARY KEY REFERENCES completions(petition_id),
  requested_by TEXT NOT NULL REFERENCES users(id),
  requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  dispatched_at TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS saved_cards (
  owner_id TEXT NOT NULL REFERENCES users(id),
  card_id TEXT NOT NULL,
  PRIMARY KEY (owner_id, card_id)
) STRICT;

CREATE TABLE IF NOT EXISTS card_pledges (
  owner_id TEXT NOT NULL,
  card_id TEXT NOT NULL,
  petition_id TEXT NOT NULL REFERENCES petitions(id),
  usd_cents INTEGER NOT NULL CHECK (usd_cents > 0),
  pledged_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (owner_id, petition_id),
  FOREIGN KEY (owner_id, card_id) REFERENCES saved_cards(owner_id, card_id)
) STRICT;

CREATE INDEX IF NOT EXISTS card_pledges_petition ON card_pledges(petition_id);
