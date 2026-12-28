DO $$ BEGIN
  CREATE TYPE fulfillment_kinds AS ENUM ('evidence', 'challenge');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE fulfillment_decisions AS ENUM ('accept', 'dismiss');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS fulfillment_submissions (
  id UUID DEFAULT uuidv7() CONSTRAINT pk_fulfillment_submissions PRIMARY KEY,
  petition_id UUID NOT NULL,
  post_type post_types NOT NULL DEFAULT 'petition',
  submitted_by_id UUID NOT NULL,
  kind fulfillment_kinds NOT NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_at TIMESTAMPTZ,
  approved_by_id UUID,
  approval_evidence TEXT,
  resolution fulfillment_decisions,
  reason TEXT,
  resolved_at TIMESTAMPTZ,
  resolved_by_id UUID,
  CONSTRAINT fk_fulfillment_submissions__submitted_by_id FOREIGN KEY (submitted_by_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT fk_fulfillment_submissions__approved_by_id FOREIGN KEY (approved_by_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT fk_fulfillment_submissions__resolved_by_id FOREIGN KEY (resolved_by_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT fk_fulfillment_submissions__petition_id_post_type FOREIGN KEY (petition_id, post_type)
    REFERENCES posts (id, type) ON DELETE RESTRICT,
  CONSTRAINT ck_fulfillment_submissions__post_type CHECK (post_type = 'petition'),
  CONSTRAINT ck_fulfillment_submissions__body CHECK (length(btrim(body)) BETWEEN 1 AND 4000),
  CONSTRAINT ck_fulfillment_submissions__snapshot CHECK (
    (kind = 'challenge' AND approved_at IS NOT NULL AND approved_by_id IS NOT NULL AND approval_evidence IS NOT NULL)
    OR (kind = 'evidence' AND approved_at IS NULL AND approved_by_id IS NULL AND approval_evidence IS NULL)
  ),
  CONSTRAINT ck_fulfillment_submissions__resolution CHECK (
    (resolution IS NULL AND reason IS NULL AND resolved_at IS NULL AND resolved_by_id IS NULL)
    OR (resolution IS NOT NULL AND reason IS NOT NULL AND length(btrim(reason)) BETWEEN 1 AND 4000
      AND resolved_at IS NOT NULL AND resolved_by_id IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_fulfillment_submissions__petition_id_post_type ON fulfillment_submissions (petition_id, post_type);
CREATE INDEX IF NOT EXISTS idx_fulfillment_submissions__submitted_by_id ON fulfillment_submissions (submitted_by_id, petition_id, id);
CREATE INDEX IF NOT EXISTS idx_fulfillment_submissions__approved_by_id ON fulfillment_submissions (approved_by_id);
CREATE INDEX IF NOT EXISTS idx_fulfillment_submissions__resolved_by_id ON fulfillment_submissions (resolved_by_id);
CREATE INDEX IF NOT EXISTS idx_fulfillment_submissions__pending ON fulfillment_submissions (id) WHERE resolution IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_fulfillment_submissions__pending ON fulfillment_submissions (petition_id, kind, submitted_by_id)
  WHERE resolution IS NULL;

COMMENT ON TABLE fulfillment_submissions IS 'Member evidence and challenges with staff decisions. A challenge preserves the original approval even after reopening.';
COMMENT ON COLUMN fulfillment_submissions.id IS 'UUIDv7 identifying one submission.';
COMMENT ON COLUMN fulfillment_submissions.petition_id IS 'Petition to which this review applies.';
COMMENT ON COLUMN fulfillment_submissions.post_type IS 'Restricts this workflow to petitions.';
COMMENT ON COLUMN fulfillment_submissions.submitted_by_id IS 'Account that supplied the information.';
COMMENT ON COLUMN fulfillment_submissions.kind IS 'Supporting evidence or a challenge to an approval.';
COMMENT ON COLUMN fulfillment_submissions.body IS 'Member statement visible to the sender and staff.';
COMMENT ON COLUMN fulfillment_submissions.created_at IS 'Time the statement was filed.';
COMMENT ON COLUMN fulfillment_submissions.approved_at IS 'Approval time at the point of challenge.';
COMMENT ON COLUMN fulfillment_submissions.approved_by_id IS 'Original approving staff member.';
COMMENT ON COLUMN fulfillment_submissions.approval_evidence IS 'Original completion evidence preserved for the challenge.';
COMMENT ON COLUMN fulfillment_submissions.resolution IS 'Staff decision. Null during review.';
COMMENT ON COLUMN fulfillment_submissions.reason IS 'Decision rationale shared with the submitter.';
COMMENT ON COLUMN fulfillment_submissions.resolved_at IS 'Time staff closed the review.';
COMMENT ON COLUMN fulfillment_submissions.resolved_by_id IS 'Staff member who recorded the decision.';
