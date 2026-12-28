CREATE OR REPLACE VIEW view_payment_reviews AS
  SELECT id AS charge_id FROM payment_charges
  WHERE state = 'uncertain' AND claimed_at < CURRENT_TIMESTAMP - INTERVAL '15 minutes'
  UNION ALL
  SELECT id FROM payment_charges
  WHERE state = 'submitted' AND claimed_at < CURRENT_TIMESTAMP - INTERVAL '3 days'
  UNION ALL
  SELECT charge_id FROM payment_dispute_reviews
  UNION ALL
  SELECT charge_id FROM payment_refund_reviews
  UNION ALL
  SELECT charge_id FROM payment_notification_deliveries
  WHERE sent_at IS NULL AND claimed_at < CURRENT_TIMESTAMP - INTERVAL '15 minutes';

COMMENT ON VIEW view_payment_reviews IS 'Active review signals for operators and worker alarms. A single charge may have several signals.';
COMMENT ON COLUMN view_payment_reviews.charge_id IS 'Charge needing follow-up. Match by existence to avoid duplicating charges.';
