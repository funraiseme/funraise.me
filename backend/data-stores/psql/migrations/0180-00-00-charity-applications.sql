-- Text bounds match charityLimits returned by the topic API.
CREATE TABLE IF NOT EXISTS charity_applications (
  id UUID DEFAULT uuidv7() CONSTRAINT pk_charity_applications PRIMARY KEY,
  charity_id UUID NOT NULL,
  topic_type topic_types NOT NULL DEFAULT 'charity',
  submitted_by_id UUID NOT NULL,
  legal_name TEXT NOT NULL,
  ein TEXT NOT NULL,
  website TEXT NOT NULL,
  evidence TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_by_id UUID,
  approved_at TIMESTAMPTZ,
  rejected_at TIMESTAMPTZ,
  rejection_reason TEXT,
  revoked_by_id UUID,
  revoked_at TIMESTAMPTZ,
  CONSTRAINT fk_charity_applications__charity_id_topic_type FOREIGN KEY (charity_id, topic_type)
    REFERENCES topics (id, type) ON DELETE RESTRICT,
  CONSTRAINT fk_charity_applications__submitted_by_id FOREIGN KEY (submitted_by_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT fk_charity_applications__reviewed_by_id FOREIGN KEY (reviewed_by_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT fk_charity_applications__revoked_by_id FOREIGN KEY (revoked_by_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT ck_charity_applications__type CHECK (topic_type = 'charity'),
  CONSTRAINT ck_charity_applications__legal_name CHECK (char_length(btrim(legal_name)) BETWEEN 1 AND 180),
  CONSTRAINT ck_charity_applications__ein CHECK (ein ~ '^[0-9]{9}$' AND ein <> '000000000'),
  CONSTRAINT ck_charity_applications__website CHECK (website LIKE 'https://%' AND char_length(website) <= 2048),
  CONSTRAINT ck_charity_applications__evidence CHECK (char_length(btrim(evidence)) BETWEEN 1 AND 2000),
  CONSTRAINT ck_charity_applications__decision CHECK (
    num_nonnulls(approved_at, rejected_at) = (reviewed_by_id IS NOT NULL)::integer
    AND (rejected_at IS NOT NULL) = (rejection_reason IS NOT NULL)
    AND (rejection_reason IS NULL OR char_length(btrim(rejection_reason)) BETWEEN 1 AND 500)
  ),
  CONSTRAINT ck_charity_applications__revocation CHECK (
    (revoked_at IS NULL) = (revoked_by_id IS NULL) AND (revoked_at IS NULL OR approved_at IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_charity_applications__charity_id_id ON charity_applications (charity_id, id);
CREATE INDEX IF NOT EXISTS idx_charity_applications__submitted_by_id ON charity_applications (submitted_by_id);
CREATE INDEX IF NOT EXISTS idx_charity_applications__reviewed_by_id ON charity_applications (reviewed_by_id);
CREATE INDEX IF NOT EXISTS idx_charity_applications__revoked_by_id ON charity_applications (revoked_by_id);
CREATE INDEX IF NOT EXISTS idx_charity_applications__pending ON charity_applications (id) WHERE reviewed_by_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_charity_applications__current ON charity_applications (charity_id)
  WHERE rejected_at IS NULL AND revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_charity_applications__approved_ein ON charity_applications (ein)
  WHERE approved_at IS NOT NULL AND revoked_at IS NULL;

COMMENT ON TABLE charity_applications IS 'Member submissions for administrator review, approved topic profiles and applicant feedback. Retain decisions with the charity record.';
COMMENT ON COLUMN charity_applications.id IS 'UUIDv7 identifying the exact submission being reviewed.';
COMMENT ON COLUMN charity_applications.charity_id IS 'Charity topic seeking eligibility for new petitions.';
COMMENT ON COLUMN charity_applications.topic_type IS 'Restricts applications to charity topics.';
COMMENT ON COLUMN charity_applications.submitted_by_id IS 'Member entitled to read private rejection feedback.';
COMMENT ON COLUMN charity_applications.legal_name IS 'Public name of the legal entity supplied by the applicant.';
COMMENT ON COLUMN charity_applications.ein IS 'Applicant supplied employer identification number, nine digits without punctuation.';
COMMENT ON COLUMN charity_applications.website IS 'Public HTTPS website supplied for administrator review.';
COMMENT ON COLUMN charity_applications.evidence IS 'Supporting material supplied privately for administrator review. Never include on public profiles.';
COMMENT ON COLUMN charity_applications.created_at IS 'Time submitted for review.';
COMMENT ON COLUMN charity_applications.reviewed_by_id IS 'Administrator recording the decision, null while pending.';
COMMENT ON COLUMN charity_applications.approved_at IS 'Time an administrator accepted this application for use on the platform.';
COMMENT ON COLUMN charity_applications.rejected_at IS 'Time an administrator declined the submission.';
COMMENT ON COLUMN charity_applications.rejection_reason IS 'Private explanation for the applicant when declined.';
COMMENT ON COLUMN charity_applications.revoked_by_id IS 'Administrator who withdrew approval.';
COMMENT ON COLUMN charity_applications.revoked_at IS 'Time this profile ceased being eligible for new petitions.';
