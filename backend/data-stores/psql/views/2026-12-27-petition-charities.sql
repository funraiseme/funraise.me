CREATE OR REPLACE VIEW view_petition_charities AS
  SELECT
    beneficiaries.petition_id,
    beneficiaries.charity_id,
    topics.name AS charity_name,
    COALESCE(SUM(pledges.usd_minor_units), 0)::bigint AS pledged_cents
  FROM petition_charities AS beneficiaries
  JOIN topics ON topics.id = beneficiaries.charity_id
  LEFT JOIN card_pledges AS pledges
    ON pledges.petition_id = beneficiaries.petition_id
    AND pledges.charity_id = beneficiaries.charity_id
  GROUP BY beneficiaries.petition_id, beneficiaries.charity_id, topics.name;

COMMENT ON VIEW view_petition_charities IS 'Public accounting by beneficiary, including eligible charities without pledges.';
COMMENT ON COLUMN view_petition_charities.petition_id IS 'Petition containing this beneficiary.';
COMMENT ON COLUMN view_petition_charities.charity_id IS 'Charity selected on this petition.';
COMMENT ON COLUMN view_petition_charities.charity_name IS 'Current public name of the charity.';
COMMENT ON COLUMN view_petition_charities.pledged_cents IS 'Total promised USD cents for this beneficiary on this petition.';
