-- All writers must infer the partial current-attempt index before this cutover.
ALTER TABLE payment_charges DROP CONSTRAINT IF EXISTS uq_payment_charges__owner_user_id_petition_id_charity_id;
COMMENT ON TABLE payment_charges IS 'One order per authorized gateway attempt. Only a definitive decline can have a donor-authorized successor.';
