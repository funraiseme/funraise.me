CREATE TABLE IF NOT EXISTS payment_dispute_reviews (
  charge_id UUID CONSTRAINT pk_payment_dispute_reviews PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_payment_dispute_reviews__charge_id FOREIGN KEY (charge_id)
    REFERENCES payment_charges (id) ON DELETE CASCADE
);
COMMENT ON TABLE payment_dispute_reviews IS 'Hold grants after observing a dispute on a verified sale. Review independently before recording any debit.';
COMMENT ON COLUMN payment_dispute_reviews.charge_id IS 'Donation frozen for grant allocation. Verified refunds can still post.';
COMMENT ON COLUMN payment_dispute_reviews.created_at IS 'First observed dispute evidence, preserved across subsequent lookups.';

CREATE INDEX IF NOT EXISTS idx_payment_notification_deliveries__review ON payment_notification_deliveries (claimed_at, charge_id)
  WHERE claimed_at IS NOT NULL AND sent_at IS NULL;
