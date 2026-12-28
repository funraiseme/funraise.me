DO $$ BEGIN
  CREATE TYPE topic_types AS ENUM ('person', 'brand', 'charity');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS topics (
  id UUID DEFAULT uuidv7() CONSTRAINT pk_topics PRIMARY KEY,
  type topic_types NOT NULL,
  name TEXT NOT NULL,
  CONSTRAINT ck_topics__name CHECK (btrim(name) <> ''),
  CONSTRAINT uq_topics__id_type UNIQUE (id, type)
);

COMMENT ON TABLE topics IS 'People, brands and charities. Only charity topics may receive pledges.';
COMMENT ON COLUMN topics.id IS 'UUIDv7 retained when the topic is renamed.';
COMMENT ON COLUMN topics.type IS 'Topic classification checked by beneficiary references.';
COMMENT ON COLUMN topics.name IS 'Public name shown in the beneficiary picker and pledge confirmation.';
