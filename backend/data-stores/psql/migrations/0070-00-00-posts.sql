DO $$ BEGIN
  CREATE TYPE post_types AS ENUM ('discussion', 'petition', 'review');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS posts (
  id UUID DEFAULT uuidv7() CONSTRAINT pk_posts PRIMARY KEY,
  type post_types NOT NULL,
  author_user_id UUID NOT NULL,
  title TEXT NOT NULL,
  first_charity_id UUID,
  CONSTRAINT fk_posts__author_user_id FOREIGN KEY (author_user_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT ck_posts__title CHECK (btrim(title) <> ''),
  CONSTRAINT ck_posts__petition_beneficiary CHECK ((type = 'petition') = (first_charity_id IS NOT NULL)),
  CONSTRAINT uq_posts__id_type UNIQUE (id, type)
);

CREATE INDEX IF NOT EXISTS idx_posts__author_user_id ON posts (author_user_id);
CREATE INDEX IF NOT EXISTS idx_posts__first_charity_id ON posts (first_charity_id);

COMMENT ON TABLE posts IS 'Public content including petitions with one or more eligible beneficiaries.';
COMMENT ON COLUMN posts.id IS 'UUIDv7 shared by the petition and all its beneficiary choices.';
COMMENT ON COLUMN posts.type IS 'Post classification used to restrict petition operations.';
COMMENT ON COLUMN posts.author_user_id IS 'Account that published the post.';
COMMENT ON COLUMN posts.title IS 'Post title describing the requested action for a petition.';
COMMENT ON COLUMN posts.first_charity_id IS 'Requires at least one beneficiary at commit. Supporters choose their own beneficiary.';

CREATE TABLE IF NOT EXISTS petition_charities (
  petition_id UUID NOT NULL,
  charity_id UUID NOT NULL,
  post_type post_types NOT NULL DEFAULT 'petition',
  topic_type topic_types NOT NULL DEFAULT 'charity',
  CONSTRAINT pk_petition_charities PRIMARY KEY (petition_id, charity_id),
  CONSTRAINT ck_petition_charities__post_type CHECK (post_type = 'petition'),
  CONSTRAINT ck_petition_charities__topic_type CHECK (topic_type = 'charity'),
  CONSTRAINT fk_petition_charities__petition_id_post_type FOREIGN KEY (petition_id, post_type)
    REFERENCES posts (id, type) ON DELETE CASCADE,
  CONSTRAINT fk_petition_charities__charity_id_topic_type FOREIGN KEY (charity_id, topic_type)
    REFERENCES topics (id, type) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_petition_charities__charity_id ON petition_charities (charity_id);

COMMENT ON TABLE petition_charities IS 'Permitted beneficiaries for each petition, including those with no pledges.';
COMMENT ON COLUMN petition_charities.petition_id IS 'Petition offering this charity to supporters.';
COMMENT ON COLUMN petition_charities.charity_id IS 'Beneficiary eligible for this petition.';
COMMENT ON COLUMN petition_charities.post_type IS 'Constrains the post reference to petitions.';
COMMENT ON COLUMN petition_charities.topic_type IS 'Constrains the topic reference to charities.';

DO $$ BEGIN
  ALTER TABLE posts ADD CONSTRAINT fk_posts__id_first_charity_id
    FOREIGN KEY (id, first_charity_id) REFERENCES petition_charities (petition_id, charity_id)
    ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
