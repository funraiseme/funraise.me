CREATE TABLE IF NOT EXISTS payment_imports (
  entry_id UUID CONSTRAINT pk_payment_imports PRIMARY KEY,
  administrator_id UUID NOT NULL,
  source_sha256 TEXT NOT NULL,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ck_payment_imports__digest CHECK (source_sha256 ~ '^[a-f0-9]{64}$'),
  CONSTRAINT fk_payment_imports__entry_id FOREIGN KEY (entry_id)
    REFERENCES payment_entries (id) ON DELETE RESTRICT,
  CONSTRAINT fk_payment_imports__administrator_id FOREIGN KEY (administrator_id)
    REFERENCES users (id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_payment_imports__administrator_id ON payment_imports (administrator_id);
CREATE INDEX IF NOT EXISTS idx_payment_imports__source_sha256 ON payment_imports (source_sha256);

COMMENT ON TABLE payment_imports IS 'Source of each imported adjustment for operator reconciliation. Preserve alongside the ledger entry.';
COMMENT ON COLUMN payment_imports.entry_id IS 'First import of this ledger entry. A replay cannot change attribution.';
COMMENT ON COLUMN payment_imports.administrator_id IS 'Administrator attesting that the external adjustment was verified.';
COMMENT ON COLUMN payment_imports.source_sha256 IS 'SHA-256 digest of the exact input bytes. No raw files or credentials are stored.';
COMMENT ON COLUMN payment_imports.imported_at IS 'Time the operator import committed the adjustment.';
