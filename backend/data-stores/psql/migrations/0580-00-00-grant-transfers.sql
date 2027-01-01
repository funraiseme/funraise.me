ALTER TYPE admin_decisions ADD VALUE IF NOT EXISTS 'start_grant_transfer';

CREATE TABLE IF NOT EXISTS grant_transfers (
  grant_request_id UUID CONSTRAINT pk_grant_transfers PRIMARY KEY,
  reference TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT fk_grant_transfers__grant_request_id FOREIGN KEY (grant_request_id) REFERENCES grant_requests (id) ON DELETE CASCADE,
  CONSTRAINT uq_grant_transfers__reference UNIQUE (reference),
  CONSTRAINT ck_grant_transfers__reference CHECK (reference ~ '^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127}$')
);

COMMENT ON TABLE grant_transfers IS 'Manual disbursements reserved by an administrator. Only a linked payout confirms payment.';
COMMENT ON COLUMN grant_transfers.grant_request_id IS 'Grant whose approval is committed to this transfer.';
COMMENT ON COLUMN grant_transfers.reference IS 'Private external transfer reference required for the payout import.';
COMMENT ON COLUMN grant_transfers.started_at IS 'Time the operator reserved the transfer before sending funds.';
