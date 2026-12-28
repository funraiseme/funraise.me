-- A recipient's read state survives pagination. Follows and replies share one ordered inbox.
CREATE TABLE IF NOT EXISTS user_notifications (
  id UUID DEFAULT uuidv7() CONSTRAINT pk_user_notifications PRIMARY KEY,
  user_id UUID NOT NULL,
  actor_user_id UUID NOT NULL,
  reply_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at TIMESTAMPTZ,
  CONSTRAINT fk_user_notifications__user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_user_notifications__actor_user_id FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_user_notifications__reply_id FOREIGN KEY (reply_id) REFERENCES post_replies (id) ON DELETE CASCADE,
  CONSTRAINT uq_user_notifications__reply_id UNIQUE (reply_id),
  CONSTRAINT ck_user_notifications__distinct CHECK (user_id <> actor_user_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_user_notifications__follow ON user_notifications (user_id, actor_user_id) WHERE reply_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_user_notifications__user_id_id ON user_notifications (user_id, id);
CREATE INDEX IF NOT EXISTS idx_user_notifications__actor_user_id ON user_notifications (actor_user_id);
COMMENT ON TABLE user_notifications IS 'Personal inbox of new follows and replies to authored posts.';
COMMENT ON COLUMN user_notifications.id IS 'UUIDv7 keyset cursor for this event.';
COMMENT ON COLUMN user_notifications.user_id IS 'Only this recipient may read or acknowledge the event.';
COMMENT ON COLUMN user_notifications.actor_user_id IS 'Follower or reply author.';
COMMENT ON COLUMN user_notifications.reply_id IS 'Reply to the recipient. Null denotes a follow, removed on unfollow.';
COMMENT ON COLUMN user_notifications.created_at IS 'When the follow or reply was recorded.';
COMMENT ON COLUMN user_notifications.read_at IS 'First acknowledgement by the recipient.';
