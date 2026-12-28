CREATE TABLE IF NOT EXISTS grant_requests (
  id UUID DEFAULT uuidv7() CONSTRAINT pk_grant_requests PRIMARY KEY,
  charge_id UUID NOT NULL,
  usd_minor_units BIGINT NOT NULL,
  verification_reference TEXT NOT NULL,
  charity_verified_at TIMESTAMPTZ NOT NULL,
  requested_by_user_id UUID NOT NULL,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_by_user_id UUID,
  approved_at TIMESTAMPTZ,
  cancelled_by_user_id UUID,
  cancelled_at TIMESTAMPTZ,
  entry_id UUID,
  CONSTRAINT fk_grant_requests__charge_id FOREIGN KEY (charge_id) REFERENCES payment_charges (id) ON DELETE RESTRICT,
  CONSTRAINT fk_grant_requests__requested_by_user_id FOREIGN KEY (requested_by_user_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT fk_grant_requests__approved_by_user_id FOREIGN KEY (approved_by_user_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT fk_grant_requests__cancelled_by_user_id FOREIGN KEY (cancelled_by_user_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT fk_grant_requests__entry_id FOREIGN KEY (entry_id) REFERENCES payment_entries (id) ON DELETE RESTRICT,
  CONSTRAINT uq_grant_requests__entry_id UNIQUE (entry_id),
  CONSTRAINT ck_grant_requests__amount CHECK (usd_minor_units > 0),
  CONSTRAINT ck_grant_requests__reference CHECK (verification_reference ~ '^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127}$'),
  CONSTRAINT ck_grant_requests__approval CHECK (
    (approved_by_user_id IS NULL) = (approved_at IS NULL) AND approved_by_user_id <> requested_by_user_id
  ),
  CONSTRAINT ck_grant_requests__cancellation CHECK ((cancelled_by_user_id IS NULL) = (cancelled_at IS NULL)),
  CONSTRAINT ck_grant_requests__payment CHECK (entry_id IS NULL OR (approved_at IS NOT NULL AND cancelled_at IS NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_grant_requests__open ON grant_requests (charge_id)
  WHERE cancelled_at IS NULL AND entry_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_grant_requests__charge_id ON grant_requests (charge_id);
CREATE INDEX IF NOT EXISTS idx_grant_requests__requested_by_user_id ON grant_requests (requested_by_user_id);
CREATE INDEX IF NOT EXISTS idx_grant_requests__approved_by_user_id ON grant_requests (approved_by_user_id);
CREATE INDEX IF NOT EXISTS idx_grant_requests__cancelled_by_user_id ON grant_requests (cancelled_by_user_id);

COMMENT ON TABLE grant_requests IS 'Two-administrator authorization of a grant allocation against one settled charge. Only a linked ledger entry records a transfer.';
COMMENT ON COLUMN grant_requests.id IS 'UUIDv7 allocation identifier included in the verified payout report.';
COMMENT ON COLUMN grant_requests.charge_id IS 'Settled donation identifying the petition and beneficiary.';
COMMENT ON COLUMN grant_requests.usd_minor_units IS 'Exact approved allocation in USD cents.';
COMMENT ON COLUMN grant_requests.verification_reference IS 'Private reference to independent charity and bank verification. Never store bank details here.';
COMMENT ON COLUMN grant_requests.charity_verified_at IS 'Verification in force at request time. Reverification requires a new request.';
COMMENT ON COLUMN grant_requests.requested_by_user_id IS 'Administrator proposing the allocation.';
COMMENT ON COLUMN grant_requests.requested_at IS 'Time of proposal.';
COMMENT ON COLUMN grant_requests.approved_by_user_id IS 'Independent administrator who reviewed the evidence.';
COMMENT ON COLUMN grant_requests.approved_at IS 'Time of approval.';
COMMENT ON COLUMN grant_requests.cancelled_by_user_id IS 'Administrator cancelling an unpaid allocation.';
COMMENT ON COLUMN grant_requests.cancelled_at IS 'Time of cancellation, preserving prior approval history.';
COMMENT ON COLUMN grant_requests.entry_id IS 'Verified payout movement linked atomically at import.';
