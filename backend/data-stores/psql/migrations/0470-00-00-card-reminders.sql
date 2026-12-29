-- Providers without usable expiry metadata create no reminder.
CREATE TABLE IF NOT EXISTS card_reminders (
  owner_user_id UUID NOT NULL,
  card_id UUID NOT NULL,
  remind_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT pk_card_reminders PRIMARY KEY (owner_user_id, card_id),
  CONSTRAINT fk_card_reminders__owner_user_id_card_id FOREIGN KEY (owner_user_id, card_id)
    REFERENCES payment_methods (owner_user_id, card_id) ON DELETE CASCADE
);
COMMENT ON TABLE card_reminders IS 'Optional private replacement prompts for sandbox methods. Closure clears the prompt while retaining the payment record.';
COMMENT ON COLUMN card_reminders.owner_user_id IS 'Donor who saved the card.';
COMMENT ON COLUMN card_reminders.card_id IS 'Saved method that may still back an open pledge.';
COMMENT ON COLUMN card_reminders.remind_at IS 'First UTC day to prompt the donor to replace this method.';
