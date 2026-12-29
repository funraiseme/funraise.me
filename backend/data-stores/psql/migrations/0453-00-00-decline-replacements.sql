CREATE TABLE IF NOT EXISTS decline_replacements (
  charge_id UUID CONSTRAINT pk_decline_replacements PRIMARY KEY,
  replacement_charge_id UUID NOT NULL,
  owner_user_id UUID NOT NULL,
  previous_card_id UUID NOT NULL,
  replacement_card_id UUID NOT NULL,
  authorized_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT fk_decline_replacements__charge_id FOREIGN KEY (charge_id) REFERENCES payment_charges (id) ON DELETE CASCADE,
  CONSTRAINT fk_decline_replacements__replacement_charge_id FOREIGN KEY (replacement_charge_id) REFERENCES payment_charges (id) ON DELETE CASCADE,
  CONSTRAINT uq_decline_replacements__replacement_charge_id UNIQUE (replacement_charge_id),
  CONSTRAINT fk_decline_replacements__owner_user_id_previous_card_id FOREIGN KEY (owner_user_id, previous_card_id)
    REFERENCES payment_methods (owner_user_id, card_id) ON DELETE RESTRICT,
  CONSTRAINT fk_decline_replacements__owner_user_id_replacement_card_id FOREIGN KEY (owner_user_id, replacement_card_id)
    REFERENCES payment_methods (owner_user_id, card_id) ON DELETE RESTRICT,
  CONSTRAINT ck_decline_replacements__distinct CHECK (charge_id <> replacement_charge_id AND previous_card_id <> replacement_card_id)
);
CREATE INDEX IF NOT EXISTS idx_decline_replacements__owner_user_id_previous_card_id
  ON decline_replacements (owner_user_id, previous_card_id);
CREATE INDEX IF NOT EXISTS idx_decline_replacements__owner_user_id_replacement_card_id
  ON decline_replacements (owner_user_id, replacement_card_id);
COMMENT ON COLUMN decline_replacements.owner_user_id IS 'Donor owning both methods and authorizing the replacement.';
COMMENT ON TABLE decline_replacements IS 'Explicit donor authorization for one new order on an existing, unchanged pledge after a decline.';
COMMENT ON COLUMN decline_replacements.charge_id IS 'Previous declined order. The primary key prevents two replacements.';
COMMENT ON COLUMN decline_replacements.replacement_charge_id IS 'New order with its own provider identity and settlement.';
COMMENT ON COLUMN decline_replacements.previous_card_id IS 'Internal card identifier at decline. No vault token or card details.';
COMMENT ON COLUMN decline_replacements.replacement_card_id IS 'Internal identifier of the newly authorized default card.';
COMMENT ON COLUMN decline_replacements.authorized_at IS 'Database time of explicit donor authorization.';
