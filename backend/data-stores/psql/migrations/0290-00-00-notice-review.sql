DO $$ BEGIN
  CREATE TYPE notice_review_decisions AS ENUM ('accepted', 'retry');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS payment_notice_reviews (
  id UUID DEFAULT uuidv7() CONSTRAINT pk_payment_notice_reviews PRIMARY KEY,
  charge_id UUID NOT NULL,
  attempt SMALLINT NOT NULL,
  claimed_at TIMESTAMPTZ NOT NULL,
  decision notice_review_decisions NOT NULL,
  verification_reference TEXT NOT NULL,
  reviewed_by_user_id UUID NOT NULL,
  reviewed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_payment_notice_reviews__charge_id FOREIGN KEY (charge_id) REFERENCES payment_charges (id) ON DELETE CASCADE,
  CONSTRAINT fk_payment_notice_reviews__reviewed_by_user_id FOREIGN KEY (reviewed_by_user_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT uq_payment_notice_reviews__charge_id_attempt UNIQUE (charge_id, attempt),
  CONSTRAINT ck_payment_notice_reviews__attempt CHECK (attempt BETWEEN 1 AND 5),
  CONSTRAINT ck_payment_notice_reviews__decision CHECK (decision = 'accepted' OR (decision = 'retry' AND attempt < 5)),
  CONSTRAINT ck_payment_notice_reviews__reference CHECK (verification_reference ~ '^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127}$')
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_notice_reviews__retry ON payment_notice_reviews (charge_id) WHERE decision = 'retry';
CREATE INDEX IF NOT EXISTS idx_payment_notice_reviews__reviewed_by_user_id ON payment_notice_reviews (reviewed_by_user_id);

COMMENT ON TABLE payment_notice_reviews IS 'Private administrator decisions for stale payment email claims. Each charge permits at most one manual retry.';
COMMENT ON COLUMN payment_notice_reviews.id IS 'UUIDv7 review identifier.';
COMMENT ON COLUMN payment_notice_reviews.charge_id IS 'Payment whose receipt or decline email was reviewed.';
COMMENT ON COLUMN payment_notice_reviews.attempt IS 'Exact delivery attempt under review before any manual retry.';
COMMENT ON COLUMN payment_notice_reviews.claimed_at IS 'Original worker claim time at database precision.';
COMMENT ON COLUMN payment_notice_reviews.decision IS 'Verified SES acceptance or authorization for one worker retry after verified nonacceptance.';
COMMENT ON COLUMN payment_notice_reviews.verification_reference IS 'Private evidence record ID. Omit recipient, message and payment details.';
COMMENT ON COLUMN payment_notice_reviews.reviewed_by_user_id IS 'Administrator who verified the provider evidence.';
COMMENT ON COLUMN payment_notice_reviews.reviewed_at IS 'Time of the review decision.';
