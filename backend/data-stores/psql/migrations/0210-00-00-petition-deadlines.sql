CREATE TABLE IF NOT EXISTS petition_deadlines (
  petition_id UUID NOT NULL,
  post_type post_types NOT NULL DEFAULT 'petition',
  expires_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT pk_petition_deadlines PRIMARY KEY (petition_id, post_type),
  CONSTRAINT ck_petition_deadlines__post_type CHECK (post_type = 'petition'),
  CONSTRAINT ck_petition_deadlines__expires_at CHECK (isfinite(expires_at)),
  CONSTRAINT fk_petition_deadlines__petition_id_post_type FOREIGN KEY (petition_id, post_type)
    REFERENCES posts (id, type) ON DELETE CASCADE
);

COMMENT ON TABLE petition_deadlines IS 'Optional creator-selected cutoffs for new pledges and completion approval. Petitions without a row remain open until approved.';
COMMENT ON COLUMN petition_deadlines.petition_id IS 'Petition with a creator-selected deadline.';
COMMENT ON COLUMN petition_deadlines.post_type IS 'Restricts deadlines to petition posts.';
COMMENT ON COLUMN petition_deadlines.expires_at IS 'Exclusive deadline for pledging or approving. An existing approval remains collectible afterward.';
