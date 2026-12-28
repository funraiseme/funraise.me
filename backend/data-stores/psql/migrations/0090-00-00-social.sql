CREATE TABLE IF NOT EXISTS topic_review_settings (
  type topic_types CONSTRAINT pk_topic_review_settings PRIMARY KEY,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE
);

INSERT INTO topic_review_settings (type) VALUES ('person'), ('brand'), ('charity')
ON CONFLICT (type) DO NOTHING;

CREATE TABLE IF NOT EXISTS public_figures (
  topic_id UUID CONSTRAINT pk_public_figures PRIMARY KEY,
  topic_type topic_types NOT NULL DEFAULT 'person',
  classified_by_id UUID NOT NULL,
  CONSTRAINT ck_public_figures__person CHECK (topic_type = 'person'),
  CONSTRAINT fk_public_figures__topic FOREIGN KEY (topic_id, topic_type) REFERENCES topics (id, type) ON DELETE RESTRICT,
  CONSTRAINT fk_public_figures__classified_by_id FOREIGN KEY (classified_by_id) REFERENCES users (id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_public_figures__classified_by_id ON public_figures (classified_by_id);

CREATE TABLE IF NOT EXISTS verified_charities (
  charity_id UUID CONSTRAINT pk_verified_charities PRIMARY KEY,
  topic_type topic_types NOT NULL DEFAULT 'charity',
  verified_by_id UUID NOT NULL,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ck_verified_charities__charity CHECK (topic_type = 'charity'),
  CONSTRAINT fk_verified_charities__topic FOREIGN KEY (charity_id, topic_type) REFERENCES topics (id, type) ON DELETE RESTRICT,
  CONSTRAINT fk_verified_charities__verified_by_id FOREIGN KEY (verified_by_id) REFERENCES users (id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_verified_charities__verified_by_id ON verified_charities (verified_by_id);
CREATE INDEX IF NOT EXISTS idx_topics__type_id ON topics (type, id);

CREATE TABLE IF NOT EXISTS post_details (
  post_id UUID CONSTRAINT pk_post_details PRIMARY KEY,
  topic_id UUID NOT NULL,
  body TEXT NOT NULL,
  rating SMALLINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ck_post_details__body CHECK (btrim(body) <> '' AND char_length(body) <= 5000),
  CONSTRAINT ck_post_details__rating CHECK (rating BETWEEN 1 AND 5),
  CONSTRAINT fk_post_details__post_id FOREIGN KEY (post_id) REFERENCES posts (id) ON DELETE CASCADE,
  CONSTRAINT fk_post_details__topic_id FOREIGN KEY (topic_id) REFERENCES topics (id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_post_details__topic_id_post_id ON post_details (topic_id, post_id);
CREATE INDEX IF NOT EXISTS idx_posts__type_id ON posts (type, id);

CREATE TABLE IF NOT EXISTS post_replies (
  id UUID DEFAULT uuidv7() CONSTRAINT pk_post_replies PRIMARY KEY,
  post_id UUID NOT NULL,
  author_user_id UUID NOT NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ck_post_replies__body CHECK (btrim(body) <> '' AND char_length(body) <= 2000),
  CONSTRAINT uq_post_replies__post_id_id UNIQUE (post_id, id),
  CONSTRAINT fk_post_replies__post_id FOREIGN KEY (post_id) REFERENCES post_details (post_id) ON DELETE CASCADE,
  CONSTRAINT fk_post_replies__author_user_id FOREIGN KEY (author_user_id) REFERENCES users (id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_post_replies__author_user_id ON post_replies (author_user_id);

CREATE TABLE IF NOT EXISTS user_follows (
  follower_id UUID NOT NULL,
  followed_id UUID NOT NULL,
  CONSTRAINT pk_user_follows PRIMARY KEY (follower_id, followed_id),
  CONSTRAINT ck_user_follows__distinct CHECK (follower_id <> followed_id),
  CONSTRAINT fk_user_follows__follower_id FOREIGN KEY (follower_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_user_follows__followed_id FOREIGN KEY (followed_id) REFERENCES users (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_user_follows__followed_id ON user_follows (followed_id);
CREATE INDEX IF NOT EXISTS idx_card_pledges__followed_feed ON card_pledges (pledged_at, owner_id, petition_id, charity_id);

CREATE TABLE IF NOT EXISTS content_reports (
  id UUID DEFAULT uuidv7() CONSTRAINT pk_content_reports PRIMARY KEY,
  post_id UUID NOT NULL,
  reply_id UUID,
  reporter_id UUID NOT NULL,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_by_id UUID,
  resolved_at TIMESTAMPTZ,
  resolution TEXT,
  CONSTRAINT fk_content_reports__reply FOREIGN KEY (post_id, reply_id) REFERENCES post_replies (post_id, id) ON DELETE RESTRICT,
  CONSTRAINT ck_content_reports__reason CHECK (btrim(reason) <> '' AND char_length(reason) <= 500),
  CONSTRAINT ck_content_reports__resolution CHECK (resolution IN ('hide', 'dismiss')),
  CONSTRAINT ck_content_reports__resolved CHECK (num_nonnulls(resolved_by_id, resolved_at, resolution) IN (0, 3)),
  CONSTRAINT fk_content_reports__post_id FOREIGN KEY (post_id) REFERENCES post_details (post_id) ON DELETE RESTRICT,
  CONSTRAINT fk_content_reports__reporter_id FOREIGN KEY (reporter_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT fk_content_reports__resolved_by_id FOREIGN KEY (resolved_by_id) REFERENCES users (id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_content_reports__post_id_reply_id ON content_reports (post_id, reply_id);
CREATE INDEX IF NOT EXISTS idx_content_reports__reporter_id ON content_reports (reporter_id);
CREATE INDEX IF NOT EXISTS idx_content_reports__resolved_by_id ON content_reports (resolved_by_id);
CREATE INDEX IF NOT EXISTS idx_content_reports__pending ON content_reports (id) WHERE resolution IS NULL;

CREATE TABLE IF NOT EXISTS hidden_posts (
  post_id UUID CONSTRAINT pk_hidden_posts PRIMARY KEY,
  report_id UUID NOT NULL,
  CONSTRAINT fk_hidden_posts__post_id FOREIGN KEY (post_id) REFERENCES posts (id) ON DELETE RESTRICT,
  CONSTRAINT fk_hidden_posts__report_id FOREIGN KEY (report_id) REFERENCES content_reports (id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_hidden_posts__report_id ON hidden_posts (report_id);

CREATE TABLE IF NOT EXISTS hidden_replies (
  reply_id UUID CONSTRAINT pk_hidden_replies PRIMARY KEY,
  report_id UUID NOT NULL,
  CONSTRAINT fk_hidden_replies__reply_id FOREIGN KEY (reply_id) REFERENCES post_replies (id) ON DELETE RESTRICT,
  CONSTRAINT fk_hidden_replies__report_id FOREIGN KEY (report_id) REFERENCES content_reports (id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_hidden_replies__report_id ON hidden_replies (report_id);

COMMENT ON TABLE topic_review_settings IS 'Per-type review eligibility. People also require public figure classification.';
COMMENT ON TABLE public_figures IS 'Explicit public figure classifications made by administrators.';
COMMENT ON TABLE verified_charities IS 'Charity topics approved by administrators for new petitions.';
COMMENT ON TABLE post_details IS 'Content and target topic shared across petitions, discussions and reviews.';
COMMENT ON TABLE post_replies IS 'Replies on an individual post.';
COMMENT ON TABLE user_follows IS 'Directional follows used for separate social feeds.';
COMMENT ON TABLE content_reports IS 'A member report and its staff decision, for a post or one reply belonging to it.';
COMMENT ON TABLE hidden_posts IS 'Moderated posts excluded from public feeds and new pledges.';
COMMENT ON TABLE hidden_replies IS 'Moderated replies excluded from post conversations.';

COMMENT ON COLUMN topic_review_settings.type IS 'Topic category controlled by this rule.';
COMMENT ON COLUMN topic_review_settings.is_enabled IS 'Whether members may publish reviews for eligible topics in this category.';
COMMENT ON COLUMN public_figures.topic_id IS 'Person whose public role allows reviews when person reviews are enabled.';
COMMENT ON COLUMN public_figures.topic_type IS 'Limits classification to person topics.';
COMMENT ON COLUMN public_figures.classified_by_id IS 'Administrator who confirmed the public role.';
COMMENT ON COLUMN verified_charities.charity_id IS 'Approved beneficiary available when creating a petition.';
COMMENT ON COLUMN verified_charities.topic_type IS 'Limits verification to charity topics.';
COMMENT ON COLUMN verified_charities.verified_by_id IS 'Administrator who approved this beneficiary.';
COMMENT ON COLUMN verified_charities.verified_at IS 'Time of beneficiary approval.';
COMMENT ON COLUMN post_details.post_id IS 'Post supplying the author, title and content type.';
COMMENT ON COLUMN post_details.topic_id IS 'Subject of the post, independent of any beneficiaries.';
COMMENT ON COLUMN post_details.body IS 'Author description, including the requested action for a petition.';
COMMENT ON COLUMN post_details.rating IS 'One to five stars for a review, otherwise null.';
COMMENT ON COLUMN post_details.created_at IS 'Time of publication.';
COMMENT ON COLUMN post_replies.id IS 'UUIDv7 used to order replies within the conversation.';
COMMENT ON COLUMN post_replies.post_id IS 'Post containing this conversation.';
COMMENT ON COLUMN post_replies.author_user_id IS 'Member who submitted this reply.';
COMMENT ON COLUMN post_replies.body IS 'Text contributed to the conversation.';
COMMENT ON COLUMN post_replies.created_at IS 'Time the reply was published.';
COMMENT ON COLUMN user_follows.follower_id IS 'Member whose feeds include activity from the followed member.';
COMMENT ON COLUMN user_follows.followed_id IS 'Member whose posts and pledges the follower subscribes to.';
COMMENT ON COLUMN content_reports.id IS 'UUIDv7 identifying a report in the staff queue.';
COMMENT ON COLUMN content_reports.post_id IS 'Reported post or parent of the reported reply.';
COMMENT ON COLUMN content_reports.reply_id IS 'Reported reply, null for a report about the post itself.';
COMMENT ON COLUMN content_reports.reporter_id IS 'Member who requested staff review.';
COMMENT ON COLUMN content_reports.reason IS 'Private explanation from the reporting member.';
COMMENT ON COLUMN content_reports.created_at IS 'Time the report entered the staff queue.';
COMMENT ON COLUMN content_reports.resolved_by_id IS 'Staff member who decided the outcome.';
COMMENT ON COLUMN content_reports.resolved_at IS 'Time of the staff decision, null while pending.';
COMMENT ON COLUMN content_reports.resolution IS 'Decision to hide the content or dismiss the report, null while pending.';
COMMENT ON COLUMN hidden_posts.post_id IS 'Post withheld from public display.';
COMMENT ON COLUMN hidden_posts.report_id IS 'Staff decision that resulted in hiding the post.';
COMMENT ON COLUMN hidden_replies.reply_id IS 'Reply withheld from public display.';
COMMENT ON COLUMN hidden_replies.report_id IS 'Staff decision that resulted in hiding the reply.';
