CREATE TABLE IF NOT EXISTS user_profiles (
  user_id UUID CONSTRAINT pk_user_profiles PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_user_profiles__user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT ck_user_profiles__name CHECK (char_length(btrim(name)) BETWEEN 1 AND 80)
);
COMMENT ON TABLE user_profiles IS 'Public display identities for social posts and pledges.';
COMMENT ON COLUMN user_profiles.user_id IS 'Account owning this profile.';
COMMENT ON COLUMN user_profiles.name IS 'Public name chosen when joining.';
COMMENT ON COLUMN user_profiles.created_at IS 'Profile creation time.';

CREATE TABLE IF NOT EXISTS user_emails (
  user_id UUID CONSTRAINT pk_user_emails PRIMARY KEY,
  address TEXT NOT NULL,
  locale TEXT NOT NULL,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_user_emails__user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT uq_user_emails__address UNIQUE (address),
  CONSTRAINT ck_user_emails__address CHECK (address = lower(btrim(address))),
  CONSTRAINT ck_user_emails__locale CHECK (locale IN ('en', 'es'))
);
COMMENT ON TABLE user_emails IS 'Verified private addresses used for sign in and confirmations.';
COMMENT ON COLUMN user_emails.user_id IS 'Account controlled by this address.';
COMMENT ON COLUMN user_emails.address IS 'Normalized address. Exclude from public responses.';
COMMENT ON COLUMN user_emails.locale IS 'Email language selected at sign in.';
COMMENT ON COLUMN user_emails.verified_at IS 'Time of the most recent email verification.';

CREATE TABLE IF NOT EXISTS user_suspensions (
  user_id UUID CONSTRAINT pk_user_suspensions PRIMARY KEY,
  administrator_id UUID NOT NULL,
  suspended_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_user_suspensions__user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_user_suspensions__administrator_id FOREIGN KEY (administrator_id) REFERENCES users (id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_user_suspensions__administrator_id ON user_suspensions(administrator_id);
COMMENT ON TABLE user_suspensions IS 'Users denied new sessions and authenticated operations.';
COMMENT ON COLUMN user_suspensions.user_id IS 'Suspended account.';
COMMENT ON COLUMN user_suspensions.administrator_id IS 'Administrator responsible for suspension.';
COMMENT ON COLUMN user_suspensions.suspended_at IS 'Suspension start time.';
