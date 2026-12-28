CREATE TABLE IF NOT EXISTS dispute_observations (
  id UUID DEFAULT uuidv7() CONSTRAINT pk_dispute_observations PRIMARY KEY,
  charge_id UUID NOT NULL CONSTRAINT uq_dispute_observations__charge_id UNIQUE,
  observed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  cleared_at TIMESTAMPTZ,
  CONSTRAINT fk_dispute_observations__charge_id FOREIGN KEY (charge_id) REFERENCES payment_dispute_reviews (charge_id) ON DELETE CASCADE
);
COMMENT ON TABLE dispute_observations IS 'Provider evidence belonging to one active dispute hold.';
COMMENT ON COLUMN dispute_observations.id IS 'Active hold identity. A later hold receives a new UUID.';
COMMENT ON COLUMN dispute_observations.charge_id IS 'Disputed donation. Releasing its hold removes the observation.';
COMMENT ON COLUMN dispute_observations.observed_at IS 'Latest blocking observation. An earlier in-flight lookup cannot clear it.';
COMMENT ON COLUMN dispute_observations.cleared_at IS 'First verified empty dispute list since the most recent blocking observation. The hold still applies.';

INSERT INTO dispute_observations (charge_id, observed_at)
SELECT charge_id, created_at FROM payment_dispute_reviews ORDER BY charge_id
ON CONFLICT (charge_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS dispute_releases (
  id UUID DEFAULT uuidv7() CONSTRAINT pk_dispute_releases PRIMARY KEY,
  charge_id UUID NOT NULL,
  held_at TIMESTAMPTZ NOT NULL,
  cleared_at TIMESTAMPTZ NOT NULL,
  verification_reference TEXT NOT NULL,
  requested_by_user_id UUID NOT NULL,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_by_user_id UUID,
  approved_at TIMESTAMPTZ,
  cancelled_by_user_id UUID,
  cancelled_at TIMESTAMPTZ,
  CONSTRAINT fk_dispute_releases__charge_id FOREIGN KEY (charge_id) REFERENCES payment_charges (id) ON DELETE RESTRICT,
  CONSTRAINT fk_dispute_releases__requested_by_user_id FOREIGN KEY (requested_by_user_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT fk_dispute_releases__approved_by_user_id FOREIGN KEY (approved_by_user_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT fk_dispute_releases__cancelled_by_user_id FOREIGN KEY (cancelled_by_user_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT ck_dispute_releases__reference CHECK (verification_reference ~ '^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127}$'),
  CONSTRAINT ck_dispute_releases__approval CHECK (
    (approved_by_user_id IS NULL) = (approved_at IS NULL) AND approved_by_user_id <> requested_by_user_id
  ),
  CONSTRAINT ck_dispute_releases__cancellation CHECK (
    (cancelled_by_user_id IS NULL) = (cancelled_at IS NULL) AND (cancelled_at IS NULL OR approved_at IS NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_dispute_releases__open ON dispute_releases (charge_id)
  WHERE cancelled_at IS NULL AND approved_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_dispute_releases__charge_id ON dispute_releases (charge_id);
CREATE INDEX IF NOT EXISTS idx_dispute_releases__requested_by_user_id ON dispute_releases (requested_by_user_id);
CREATE INDEX IF NOT EXISTS idx_dispute_releases__approved_by_user_id ON dispute_releases (approved_by_user_id);
CREATE INDEX IF NOT EXISTS idx_dispute_releases__cancelled_by_user_id ON dispute_releases (cancelled_by_user_id);

COMMENT ON TABLE dispute_releases IS 'Permanent record of proposed, cancelled and approved dispute hold releases. No money movement.';
COMMENT ON COLUMN dispute_releases.id IS 'UUIDv7 decision request identifier.';
COMMENT ON COLUMN dispute_releases.charge_id IS 'Settled donation under review.';
COMMENT ON COLUMN dispute_releases.held_at IS 'First observation of the disputed sale for this hold.';
COMMENT ON COLUMN dispute_releases.cleared_at IS 'Evidence timestamp at proposal. A renewed dispute invalidates approval.';
COMMENT ON COLUMN dispute_releases.verification_reference IS 'Private case record identifier only.';
COMMENT ON COLUMN dispute_releases.requested_by_user_id IS 'Administrator who checked the processor and ledger.';
COMMENT ON COLUMN dispute_releases.requested_at IS 'Time of proposal.';
COMMENT ON COLUMN dispute_releases.approved_by_user_id IS 'Independent administrator who approved release.';
COMMENT ON COLUMN dispute_releases.approved_at IS 'Time the active hold was removed.';
COMMENT ON COLUMN dispute_releases.cancelled_by_user_id IS 'Administrator who withdrew the proposal.';
COMMENT ON COLUMN dispute_releases.cancelled_at IS 'Time of withdrawal.';
