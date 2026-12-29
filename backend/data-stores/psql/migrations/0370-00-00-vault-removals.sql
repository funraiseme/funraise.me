-- Credentials must survive a crash between local deletion and gateway acknowledgement.
-- No account relation remains once a token is moved out of the payment path.
CREATE TABLE IF NOT EXISTS vault_removals (
  id UUID DEFAULT uuidv7() CONSTRAINT pk_vault_removals PRIMARY KEY,
  vault_token TEXT NOT NULL,
  available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ck_vault_removals__token CHECK (length(vault_token) > 0)
);
CREATE INDEX IF NOT EXISTS idx_vault_removals__available_at ON vault_removals (available_at, id);
COMMENT ON TABLE vault_removals IS 'Private Braintree sandbox deletion outbox. The worker deletes each row after confirmed removal or absence.';
COMMENT ON COLUMN vault_removals.id IS 'Independent removal identifier. No account identifier is stored.';
COMMENT ON COLUMN vault_removals.vault_token IS 'Opaque method identifier used exclusively to remove a vaulted card.';
COMMENT ON COLUMN vault_removals.available_at IS 'Earliest time another worker can attempt this deletion.';
