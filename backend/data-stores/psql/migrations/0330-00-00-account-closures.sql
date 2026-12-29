CREATE TABLE IF NOT EXISTS account_closures (
  user_id UUID CONSTRAINT pk_account_closures PRIMARY KEY,
  closed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_account_closures__user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

COMMENT ON TABLE account_closures IS 'Account deletion marker. Retain while historical records reference the user so old sessions cannot resume.';
COMMENT ON COLUMN account_closures.user_id IS 'Pseudonymous user key retained with posts, payment and moderation records.';
COMMENT ON COLUMN account_closures.closed_at IS 'Time when local account access and identifying details were removed.';
