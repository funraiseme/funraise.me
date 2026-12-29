CREATE TABLE IF NOT EXISTS notification_preferences (
  user_email_id UUID CONSTRAINT pk_notification_preferences PRIMARY KEY,
  reminders_enabled_at TIMESTAMPTZ,
  expirations_enabled_at TIMESTAMPTZ,
  CONSTRAINT fk_notification_preferences__user_email_id FOREIGN KEY (user_email_id) REFERENCES user_emails (user_id) ON DELETE CASCADE
);
COMMENT ON TABLE notification_preferences IS 'Optional deadline emails. No row means no consent. Does not control transactional messages.';
COMMENT ON COLUMN notification_preferences.user_email_id IS 'Verified address owner. Removing the address clears consent.';
COMMENT ON COLUMN notification_preferences.reminders_enabled_at IS 'Most recent opt-in for reminders before a deadline. Null when disabled.';
COMMENT ON COLUMN notification_preferences.expirations_enabled_at IS 'Opt-in must precede the cutoff to receive an expiration email. Null when disabled.';

CREATE TABLE IF NOT EXISTS deadline_deliveries (
  user_email_id UUID NOT NULL,
  post_id UUID NOT NULL,
  is_expired BOOLEAN NOT NULL,
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  sent_at TIMESTAMPTZ,
  CONSTRAINT pk_deadline_deliveries PRIMARY KEY (user_email_id, post_id, is_expired),
  CONSTRAINT fk_deadline_deliveries__user_email_id FOREIGN KEY (user_email_id) REFERENCES user_emails (user_id) ON DELETE CASCADE,
  CONSTRAINT fk_deadline_deliveries__post_id FOREIGN KEY (post_id) REFERENCES posts (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_deadline_deliveries__post_id ON deadline_deliveries (post_id);
COMMENT ON TABLE deadline_deliveries IS 'At most one attempt per supporter, petition and phase regardless of beneficiary count. Removing the address clears the records.';
COMMENT ON COLUMN deadline_deliveries.user_email_id IS 'Verified recipient. No email address is copied into this table.';
COMMENT ON COLUMN deadline_deliveries.post_id IS 'Petition with a creator-selected deadline.';
COMMENT ON COLUMN deadline_deliveries.is_expired IS 'False for a reminder before the deadline. True for an unapproved expiration.';
COMMENT ON COLUMN deadline_deliveries.claimed_at IS 'Durable claim before sending. An ambiguous outcome is never retried automatically.';
COMMENT ON COLUMN deadline_deliveries.sent_at IS 'SES acknowledged delivery submission at this time. Null if acceptance is unknown.';
