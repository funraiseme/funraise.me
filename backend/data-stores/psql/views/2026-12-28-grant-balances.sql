CREATE OR REPLACE VIEW view_grant_balances AS
  SELECT charge_id, SUM(CASE WHEN kind = 'settlement' THEN usd_minor_units ELSE -usd_minor_units END) AS available_minor_units
  FROM payment_entries
  GROUP BY charge_id;

COMMENT ON VIEW view_grant_balances IS 'Net recorded funds per donation. Grant approvals do not move money.';
COMMENT ON COLUMN view_grant_balances.charge_id IS 'Settled donation with recorded movements.';
COMMENT ON COLUMN view_grant_balances.available_minor_units IS 'Settlement less all deductions, including paid grants, in USD cents.';
