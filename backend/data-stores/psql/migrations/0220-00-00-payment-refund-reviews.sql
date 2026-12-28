CREATE TABLE IF NOT EXISTS payment_refund_reviews (
  charge_id UUID CONSTRAINT pk_payment_refund_reviews PRIMARY KEY,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_payment_refund_reviews__charge_id FOREIGN KEY (charge_id)
    REFERENCES payment_charges (id) ON DELETE CASCADE,
  CONSTRAINT ck_payment_refund_reviews__reason CHECK (reason IN ('sale', 'credits', 'ledger'))
);
COMMENT ON TABLE payment_refund_reviews IS 'Quarantined sandbox charges excluded from automated and imported refunds pending independent review.';
COMMENT ON COLUMN payment_refund_reviews.charge_id IS 'Settled charge whose refund history needs review.';
COMMENT ON COLUMN payment_refund_reviews.reason IS 'Mismatch in the sale, refund credits or existing ledger. Never store raw provider payloads.';
COMMENT ON COLUMN payment_refund_reviews.created_at IS 'First time the worker detected conflicting evidence.';
