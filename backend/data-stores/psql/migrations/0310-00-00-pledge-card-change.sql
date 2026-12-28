CREATE TABLE IF NOT EXISTS pledge_card_changes (
  owner_user_id UUID NOT NULL,
  petition_id UUID NOT NULL,
  charity_id UUID NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT pk_pledge_card_changes PRIMARY KEY (owner_user_id, petition_id, charity_id),
  CONSTRAINT fk_pledge_card_changes__owner_user_id_petition_id_charity_id
    FOREIGN KEY (owner_user_id, petition_id, charity_id)
    REFERENCES card_pledges (owner_user_id, petition_id, charity_id) ON DELETE CASCADE
);
COMMENT ON TABLE pledge_card_changes IS 'Latest explicit card change shown in donor pledge history. Cancelling the pledge removes the confirmation so a new promise starts without it.';
COMMENT ON COLUMN pledge_card_changes.owner_user_id IS 'Donor who authorized a different card for this pledge.';
COMMENT ON COLUMN pledge_card_changes.petition_id IS 'Petition whose condition remains unchanged.';
COMMENT ON COLUMN pledge_card_changes.charity_id IS 'One beneficiary selected by the donor.';
COMMENT ON COLUMN pledge_card_changes.changed_at IS 'Time of the most recent confirmation to use the new default card.';
