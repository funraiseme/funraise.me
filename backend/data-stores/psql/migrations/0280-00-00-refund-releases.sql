CREATE TABLE IF NOT EXISTS refund_releases (
  id UUID DEFAULT uuidv7() CONSTRAINT pk_refund_releases PRIMARY KEY,
  charge_id UUID NOT NULL,
  held_at TIMESTAMPTZ NOT NULL,
  reason refund_review_reasons NOT NULL,
  evidence_digest TEXT NOT NULL,
  refund_minor_units BIGINT NOT NULL,
  verification_reference TEXT NOT NULL,
  requested_by_user_id UUID NOT NULL,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_by_user_id UUID,
  approved_at TIMESTAMPTZ,
  cancelled_by_user_id UUID,
  cancelled_at TIMESTAMPTZ,
  CONSTRAINT fk_refund_releases__charge_id FOREIGN KEY (charge_id) REFERENCES payment_charges (id) ON DELETE RESTRICT,
  CONSTRAINT fk_refund_releases__requested_by_user_id FOREIGN KEY (requested_by_user_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT fk_refund_releases__approved_by_user_id FOREIGN KEY (approved_by_user_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT fk_refund_releases__cancelled_by_user_id FOREIGN KEY (cancelled_by_user_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT ck_refund_releases__digest CHECK (evidence_digest ~ '^[a-f0-9]{64}$'),
  CONSTRAINT ck_refund_releases__amount CHECK (refund_minor_units >= 0),
  CONSTRAINT ck_refund_releases__reference CHECK (verification_reference ~ '^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127}$'),
  CONSTRAINT ck_refund_releases__approval CHECK (
    (approved_by_user_id IS NULL) = (approved_at IS NULL) AND approved_by_user_id <> requested_by_user_id
  ),
  CONSTRAINT ck_refund_releases__cancellation CHECK (
    (cancelled_by_user_id IS NULL) = (cancelled_at IS NULL) AND (cancelled_at IS NULL OR approved_at IS NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_refund_releases__open ON refund_releases (charge_id)
  WHERE cancelled_at IS NULL AND approved_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_refund_releases__charge_id ON refund_releases (charge_id);
CREATE INDEX IF NOT EXISTS idx_refund_releases__requested_by_user_id ON refund_releases (requested_by_user_id);
CREATE INDEX IF NOT EXISTS idx_refund_releases__approved_by_user_id ON refund_releases (approved_by_user_id);
CREATE INDEX IF NOT EXISTS idx_refund_releases__cancelled_by_user_id ON refund_releases (cancelled_by_user_id);

COMMENT ON TABLE refund_releases IS 'Permanent record of proposed, cancelled and approved refund hold releases. Approval reconciles already settled credits.';
COMMENT ON COLUMN refund_releases.id IS 'UUIDv7 decision request identifier.';
COMMENT ON COLUMN refund_releases.charge_id IS 'Settled donation under review.';
COMMENT ON COLUMN refund_releases.held_at IS 'First observation of the refund conflict for this hold.';
COMMENT ON COLUMN refund_releases.reason IS 'Original reason for the refund hold.';
COMMENT ON COLUMN refund_releases.evidence_digest IS 'SHA-256 of the verified sale identity and ordered refund references and amounts, checked again on approval.';
COMMENT ON COLUMN refund_releases.refund_minor_units IS 'Total settled refunds on the sale in USD cents including previously recorded credits.';
COMMENT ON COLUMN refund_releases.verification_reference IS 'Private case record identifier only.';
COMMENT ON COLUMN refund_releases.requested_by_user_id IS 'Administrator who checked the processor and ledger.';
COMMENT ON COLUMN refund_releases.requested_at IS 'Time of proposal.';
COMMENT ON COLUMN refund_releases.approved_by_user_id IS 'Independent administrator who approved release.';
COMMENT ON COLUMN refund_releases.approved_at IS 'Time the active hold was removed.';
COMMENT ON COLUMN refund_releases.cancelled_by_user_id IS 'Administrator who withdrew the proposal.';
COMMENT ON COLUMN refund_releases.cancelled_at IS 'Time of withdrawal.';
