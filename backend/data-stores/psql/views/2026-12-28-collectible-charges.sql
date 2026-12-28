CREATE OR REPLACE VIEW view_collectible_charges AS
  SELECT c.id AS charge_id
  FROM payment_charges c
  JOIN verified_charities v ON v.charity_id = c.charity_id
  WHERE c.state = 'ready'
    AND NOT EXISTS (SELECT 1 FROM hidden_posts h WHERE h.post_id = c.petition_id);

COMMENT ON VIEW view_collectible_charges IS 'Ready charges still eligible at dispatch and again when claimed by a worker.';
COMMENT ON COLUMN view_collectible_charges.charge_id IS 'Charge for a visible petition and a currently verified beneficiary.';
