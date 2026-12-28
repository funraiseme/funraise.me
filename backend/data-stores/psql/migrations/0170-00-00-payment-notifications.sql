CREATE TABLE IF NOT EXISTS payment_notification_outbox (
  charge_id UUID CONSTRAINT pk_payment_notification_outbox PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  attempts SMALLINT NOT NULL DEFAULT 0,
  claimed_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  CONSTRAINT fk_payment_notification_outbox__charge_id FOREIGN KEY (charge_id)
    REFERENCES payment_charges (id) ON DELETE CASCADE,
  CONSTRAINT ck_payment_notification_outbox__attempts CHECK (attempts BETWEEN 0 AND 5),
  CONSTRAINT ck_payment_notification_outbox__delivery CHECK (
    (claimed_at IS NULL AND sent_at IS NULL AND attempts < 5)
    OR (claimed_at IS NOT NULL AND attempts > 0)
  )
);
CREATE INDEX IF NOT EXISTS idx_payment_notification_outbox__pending
  ON payment_notification_outbox (next_attempt_at, charge_id) WHERE claimed_at IS NULL;
COMMENT ON TABLE payment_notification_outbox IS 'One private result notice per settled or declined charge. Preview charges never send.';
COMMENT ON COLUMN payment_notification_outbox.charge_id IS 'Receipt reference and unique key for the terminal outcome.';
COMMENT ON COLUMN payment_notification_outbox.created_at IS 'Time the charge outcome was recorded.';
COMMENT ON COLUMN payment_notification_outbox.next_attempt_at IS 'Earliest delivery time after explicit provider throttling.';
COMMENT ON COLUMN payment_notification_outbox.attempts IS 'Count of delivery claims, capped at five.';
COMMENT ON COLUMN payment_notification_outbox.claimed_at IS 'Committed before SES dispatch. A stale unsent claim requires operator review.';
COMMENT ON COLUMN payment_notification_outbox.sent_at IS 'Time SES acknowledged the message, without implying inbox delivery.';
