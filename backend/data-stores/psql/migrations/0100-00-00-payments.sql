DO $$ BEGIN
  CREATE TYPE payment_providers AS ENUM ('preview', 'braintree_sandbox');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE charge_states AS ENUM ('ready', 'uncertain', 'submitted', 'settled', 'declined');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE ledger_kinds AS ENUM ('settlement', 'fee', 'refund', 'dispute', 'payout');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS payment_methods (
  owner_id UUID NOT NULL,
  card_id UUID NOT NULL,
  provider payment_providers NOT NULL,
  vault_token TEXT NOT NULL,
  CONSTRAINT pk_payment_methods PRIMARY KEY (owner_id, card_id),
  CONSTRAINT fk_payment_methods__owner_id_card_id FOREIGN KEY (owner_id, card_id)
    REFERENCES saved_cards (owner_id, card_id) ON DELETE CASCADE,
  CONSTRAINT ck_payment_methods__token CHECK (length(vault_token) > 0)
);
COMMENT ON TABLE payment_methods IS 'Private credentials for the sandbox or a synthetic preview card. Never included in queue payloads or accounting.';
COMMENT ON COLUMN payment_methods.owner_id IS 'Owner of this card.';
COMMENT ON COLUMN payment_methods.card_id IS 'Internal card referenced by the original pledge.';
COMMENT ON COLUMN payment_methods.provider IS 'Only sandbox and local preview providers are supported.';
COMMENT ON COLUMN payment_methods.vault_token IS 'Opaque provider reference. Never a card number or security code.';

CREATE TABLE IF NOT EXISTS user_active_cards (
  user_id UUID CONSTRAINT pk_user_active_cards PRIMARY KEY,
  card_id UUID NOT NULL,
  CONSTRAINT fk_user_active_cards__user_id_card_id FOREIGN KEY (user_id, card_id)
    REFERENCES payment_methods (owner_id, card_id) ON DELETE CASCADE
);
COMMENT ON TABLE user_active_cards IS 'Default payment method for new pledges. Changing it leaves prior pledges unchanged.';
COMMENT ON COLUMN user_active_cards.user_id IS 'Supporter selecting a card.';
COMMENT ON COLUMN user_active_cards.card_id IS 'Current card belonging to the supporter.';

CREATE TABLE IF NOT EXISTS payment_charges (
  id UUID DEFAULT uuidv7() CONSTRAINT pk_payment_charges PRIMARY KEY,
  owner_id UUID NOT NULL,
  petition_id UUID NOT NULL,
  charity_id UUID NOT NULL,
  state charge_states NOT NULL DEFAULT 'ready',
  provider_reference TEXT,
  enqueued_at TIMESTAMPTZ,
  claimed_at TIMESTAMPTZ,
  CONSTRAINT uq_payment_charges__owner_id_petition_id_charity_id UNIQUE (owner_id, petition_id, charity_id),
  CONSTRAINT uq_payment_charges__provider_reference UNIQUE (provider_reference),
  CONSTRAINT fk_payment_charges__petition_id FOREIGN KEY (petition_id)
    REFERENCES collection_outbox (petition_id) ON DELETE RESTRICT,
  CONSTRAINT fk_payment_charges__owner_id_petition_id_charity_id FOREIGN KEY (owner_id, petition_id, charity_id)
    REFERENCES card_pledges (owner_id, petition_id, charity_id) ON DELETE RESTRICT,
  CONSTRAINT ck_payment_charges__reference CHECK (state NOT IN ('submitted', 'settled') OR provider_reference IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_payment_charges__petition_id_charity_id ON payment_charges (petition_id, charity_id);
CREATE INDEX IF NOT EXISTS idx_payment_charges__ready ON payment_charges (enqueued_at NULLS FIRST, id) WHERE state = 'ready';
CREATE INDEX IF NOT EXISTS idx_collection_outbox__pending ON collection_outbox (requested_at, petition_id) WHERE dispatched_at IS NULL;
COMMENT ON TABLE payment_charges IS 'One durable gateway attempt per authorized pledge. Operators reconcile ambiguous outcomes using the order identifier.';
COMMENT ON COLUMN payment_charges.id IS 'UUIDv7 sent as the gateway order identifier.';
COMMENT ON COLUMN payment_charges.owner_id IS 'Supporter on the authorized pledge.';
COMMENT ON COLUMN payment_charges.petition_id IS 'Petition with an administrator collection request.';
COMMENT ON COLUMN payment_charges.charity_id IS 'Beneficiary chosen on the original pledge.';
COMMENT ON COLUMN payment_charges.state IS 'A worker commits uncertain before calling the gateway. Only ready charges can be claimed.';
COMMENT ON COLUMN payment_charges.provider_reference IS 'Unique external transaction reference used during settlement.';
COMMENT ON COLUMN payment_charges.enqueued_at IS 'Time the queue accepted the job. Stale ready jobs may be dispatched again.';
COMMENT ON COLUMN payment_charges.claimed_at IS 'Time the charge stopped being eligible for automatic retry.';

CREATE TABLE IF NOT EXISTS payment_entries (
  id UUID DEFAULT uuidv7() CONSTRAINT pk_payment_entries PRIMARY KEY,
  charge_id UUID NOT NULL,
  kind ledger_kinds NOT NULL,
  usd_cents BIGINT NOT NULL,
  event_reference TEXT NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_payment_entries__charge_id FOREIGN KEY (charge_id) REFERENCES payment_charges (id) ON DELETE RESTRICT,
  CONSTRAINT ck_payment_entries__positive_amount CHECK (usd_cents > 0),
  CONSTRAINT uq_payment_entries__event_reference UNIQUE (event_reference)
);
CREATE INDEX IF NOT EXISTS idx_payment_entries__charge_id ON payment_entries (charge_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_entries__settlement ON payment_entries (charge_id) WHERE kind = 'settlement';
COMMENT ON TABLE payment_entries IS 'Append-only monetary movements for public beneficiary accounting. One settlement per charge.';
COMMENT ON COLUMN payment_entries.id IS 'UUIDv7 ledger entry identifier.';
COMMENT ON COLUMN payment_entries.charge_id IS 'Charge identifying the original supporter and beneficiary.';
COMMENT ON COLUMN payment_entries.kind IS 'Settlement credits funds. All other entries deduct funds.';
COMMENT ON COLUMN payment_entries.usd_cents IS 'Positive absolute amount in USD cents.';
COMMENT ON COLUMN payment_entries.event_reference IS 'Stable unique identifier for one external movement allocation, including any charge split.';
COMMENT ON COLUMN payment_entries.recorded_at IS 'Time the verified movement entered the ledger.';
