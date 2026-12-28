CREATE TABLE IF NOT EXISTS revoked_pledges (
  id UUID DEFAULT uuidv7() CONSTRAINT pk_revoked_pledges PRIMARY KEY,
  owner_id UUID NOT NULL,
  card_id UUID NOT NULL,
  petition_id UUID NOT NULL,
  charity_id UUID NOT NULL,
  usd_cents BIGINT NOT NULL,
  pledged_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ck_revoked_pledges__positive_amount CHECK (usd_cents > 0),
  CONSTRAINT fk_revoked_pledges__owner_id_card_id FOREIGN KEY (owner_id, card_id)
    REFERENCES saved_cards (owner_id, card_id) ON DELETE RESTRICT,
  CONSTRAINT fk_revoked_pledges__petition_id_charity_id FOREIGN KEY (petition_id, charity_id)
    REFERENCES petition_charities (petition_id, charity_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_revoked_pledges__owner_id_card_id ON revoked_pledges (owner_id, card_id);
CREATE INDEX IF NOT EXISTS idx_revoked_pledges__petition_id_charity_id ON revoked_pledges (petition_id, charity_id);

COMMENT ON TABLE revoked_pledges IS 'History of uncollected promises canceled by their owners before petition completion.';
COMMENT ON COLUMN revoked_pledges.id IS 'Unique revocation, including repeat pledges to the same charity.';
COMMENT ON COLUMN revoked_pledges.owner_id IS 'Supporter who made and canceled this promise.';
COMMENT ON COLUMN revoked_pledges.card_id IS 'Internal reference to the originally selected card.';
COMMENT ON COLUMN revoked_pledges.petition_id IS 'Petition that was still open when canceled.';
COMMENT ON COLUMN revoked_pledges.charity_id IS 'Beneficiary of the canceled promise.';
COMMENT ON COLUMN revoked_pledges.usd_cents IS 'Whole USD cents released from the pledge total.';
COMMENT ON COLUMN revoked_pledges.pledged_at IS 'Original pledge creation time.';
COMMENT ON COLUMN revoked_pledges.revoked_at IS 'Time the supporter withdrew the promise.';
