-- One replaceable reconciliation target per enrolled petition, independent of ledger entries.
CREATE TABLE IF NOT EXISTS verified_statements (
  post_id UUID CONSTRAINT pk_verified_statements PRIMARY KEY,
  administrator_user_id UUID NOT NULL,
  statement_sha256 TEXT NOT NULL,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ck_verified_statements__digest CHECK (statement_sha256 ~ '^[a-f0-9]{64}$'),
  CONSTRAINT fk_verified_statements__post_id FOREIGN KEY (post_id) REFERENCES posts (id) ON DELETE CASCADE,
  CONSTRAINT fk_verified_statements__administrator_user_id FOREIGN KEY (administrator_user_id) REFERENCES users (id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_verified_statements__administrator_user_id ON verified_statements (administrator_user_id);
COMMENT ON TABLE verified_statements IS 'Latest operator-verified full statement per petition. The worker compares this digest against the ledger and signals stale attestations.';
COMMENT ON COLUMN verified_statements.post_id IS 'Petition covered by the statement.';
COMMENT ON COLUMN verified_statements.administrator_user_id IS 'Operator attesting the normalized external statement.';
COMMENT ON COLUMN verified_statements.statement_sha256 IS 'Digest of normalized movements ordered by event reference. The original remains with the operator.';
COMMENT ON COLUMN verified_statements.verified_at IS 'Time the latest independent statement was registered.';
