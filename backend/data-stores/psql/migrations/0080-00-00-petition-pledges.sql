CREATE TABLE IF NOT EXISTS saved_cards (
  owner_id UUID NOT NULL,
  card_id UUID NOT NULL DEFAULT uuidv7(),
  CONSTRAINT pk_saved_cards PRIMARY KEY (owner_id, card_id),
  CONSTRAINT fk_saved_cards__owner_id FOREIGN KEY (owner_id) REFERENCES users (id) ON DELETE RESTRICT
);

COMMENT ON TABLE saved_cards IS 'Internal card references available to each supporter. No card details are stored here.';
COMMENT ON COLUMN saved_cards.owner_id IS 'Supporter who may pledge with this card.';
COMMENT ON COLUMN saved_cards.card_id IS 'UUIDv7 identifying a saved card within the account.';

CREATE TABLE IF NOT EXISTS card_pledges (
  owner_id UUID NOT NULL,
  card_id UUID NOT NULL,
  petition_id UUID NOT NULL,
  charity_id UUID NOT NULL,
  usd_cents BIGINT NOT NULL,
  pledged_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT pk_card_pledges PRIMARY KEY (owner_id, petition_id, charity_id),
  CONSTRAINT ck_card_pledges__positive_amount CHECK (usd_cents > 0),
  CONSTRAINT fk_card_pledges__owner_id_card_id FOREIGN KEY (owner_id, card_id)
    REFERENCES saved_cards (owner_id, card_id) ON DELETE RESTRICT,
  CONSTRAINT fk_card_pledges__petition_id_charity_id FOREIGN KEY (petition_id, charity_id)
    REFERENCES petition_charities (petition_id, charity_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_card_pledges__petition_id_charity_id ON card_pledges (petition_id, charity_id);
CREATE INDEX IF NOT EXISTS idx_card_pledges__owner_id_card_id ON card_pledges (owner_id, card_id);

COMMENT ON TABLE card_pledges IS 'One conditional promise per supporter and beneficiary on each petition.';
COMMENT ON COLUMN card_pledges.owner_id IS 'Supporter authorizing the pledge.';
COMMENT ON COLUMN card_pledges.card_id IS 'Card chosen by the supporter for later collection.';
COMMENT ON COLUMN card_pledges.petition_id IS 'Petition whose verified completion permits collection.';
COMMENT ON COLUMN card_pledges.charity_id IS 'Charity selected by the supporter from this petition’s beneficiaries.';
COMMENT ON COLUMN card_pledges.usd_cents IS 'Whole USD cents pledged before any payment is collected.';
COMMENT ON COLUMN card_pledges.pledged_at IS 'Time the supporter made the pledge.';

CREATE TABLE IF NOT EXISTS completions (
  petition_id UUID CONSTRAINT pk_completions PRIMARY KEY,
  post_type post_types NOT NULL DEFAULT 'petition',
  approved_by_id UUID NOT NULL,
  evidence TEXT NOT NULL,
  approved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ck_completions__post_type CHECK (post_type = 'petition'),
  CONSTRAINT ck_completions__evidence CHECK (btrim(evidence) <> ''),
  CONSTRAINT fk_completions__petition_id_post_type FOREIGN KEY (petition_id, post_type)
    REFERENCES posts (id, type) ON DELETE RESTRICT,
  CONSTRAINT fk_completions__approved_by_id FOREIGN KEY (approved_by_id) REFERENCES users (id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_completions__approved_by_id ON completions (approved_by_id);

COMMENT ON TABLE completions IS 'One staff verification closes pledging for every beneficiary on the petition.';
COMMENT ON COLUMN completions.petition_id IS 'Petition whose action was completed.';
COMMENT ON COLUMN completions.post_type IS 'Constrains verification to petition posts.';
COMMENT ON COLUMN completions.approved_by_id IS 'Staff account that verified the action.';
COMMENT ON COLUMN completions.evidence IS 'Evidence supporting the verification decision.';
COMMENT ON COLUMN completions.approved_at IS 'Time the action was verified.';

CREATE TABLE IF NOT EXISTS collection_outbox (
  petition_id UUID CONSTRAINT pk_collection_outbox PRIMARY KEY,
  requested_by_id UUID NOT NULL,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  dispatched_at TIMESTAMPTZ,
  CONSTRAINT fk_collection_outbox__petition_id FOREIGN KEY (petition_id) REFERENCES completions (petition_id) ON DELETE RESTRICT,
  CONSTRAINT fk_collection_outbox__requested_by_id FOREIGN KEY (requested_by_id) REFERENCES users (id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_collection_outbox__requested_by_id ON collection_outbox (requested_by_id);

COMMENT ON TABLE collection_outbox IS 'Persists the administrator’s decision across a failure between commit and queue dispatch. Each petition can request collection once.';
COMMENT ON COLUMN collection_outbox.petition_id IS 'Verified petition whose pledges may be collected.';
COMMENT ON COLUMN collection_outbox.requested_by_id IS 'Administrator who requested collection.';
COMMENT ON COLUMN collection_outbox.requested_at IS 'Time collection was requested.';
COMMENT ON COLUMN collection_outbox.dispatched_at IS 'Time the queue accepted this request. Null while pending.';
