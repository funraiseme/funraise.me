DO $$ BEGIN
  CREATE TYPE admin_decisions AS ENUM (
    'role_member',
    'role_staff',
    'role_moderator',
    'suspend',
    'restore',
    'enable_completion',
    'disable_completion',
    'approve_completion',
    'request_collection',
    'accept_evidence',
    'dismiss_evidence',
    'accept_challenge',
    'dismiss_challenge',
    'hide',
    'dismiss',
    'verify_charity',
    'reject_charity',
    'revoke_charity',
    'public_figure',
    'private_person',
    'enable_reviews',
    'disable_reviews',
    'request_grant',
    'approve_grant',
    'cancel_grant',
    'request_refund_release',
    'approve_refund_release',
    'cancel_refund_release',
    'request_dispute_release',
    'approve_dispute_release',
    'cancel_dispute_release',
    'accepted',
    'retry',
    'import_adjustment'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Mutable permissions and reversible approvals cannot reconstruct earlier decisions.
-- Preserve only identifiers, even when the subject or operator is later removed.
CREATE TABLE IF NOT EXISTS admin_decision_events (
  id UUID DEFAULT uuidv7() CONSTRAINT pk_admin_decision_events PRIMARY KEY,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  decision admin_decisions NOT NULL,
  operator_key UUID NOT NULL,
  record_key UUID,
  permission_role user_roles,
  review_type topic_types,
  CONSTRAINT ck_admin_decision_events__subject CHECK (
    num_nonnulls(record_key, permission_role, review_type) = 1
    AND CASE
      WHEN decision IN ('enable_completion','disable_completion')
        THEN permission_role IS NOT NULL AND permission_role IN ('staff','moderator')
      WHEN decision IN ('enable_reviews','disable_reviews')
        THEN review_type IS NOT NULL
      ELSE record_key IS NOT NULL
    END
  )
);

COMMENT ON TABLE admin_decision_events IS 'Append-only decisions for the administrator audit screen. Operations owns retention. Review retention before production and preserve records pending that decision.';
COMMENT ON COLUMN admin_decision_events.id IS 'UUIDv7 orders events for the audit cursor.';
COMMENT ON COLUMN admin_decision_events.occurred_at IS 'Database time when the action was recorded in its originating transaction.';
COMMENT ON COLUMN admin_decision_events.decision IS 'Action taken by an authorized operator.';
COMMENT ON COLUMN admin_decision_events.operator_key IS 'Operator UUID at decision time. Retained even if that account is removed.';
COMMENT ON COLUMN admin_decision_events.record_key IS 'Historical record UUID at decision time, independent of later deletion or revocation.';
COMMENT ON COLUMN admin_decision_events.permission_role IS 'Role affected by a completion permission change.';
COMMENT ON COLUMN admin_decision_events.review_type IS 'Topic type affected by a review setting change.';

CREATE OR REPLACE FUNCTION fn_reject_mutation() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'This record is append-only' USING ERRCODE = '55000';
END;
$$;
COMMENT ON FUNCTION fn_reject_mutation() IS 'Reject mutation of previously recorded events.';

CREATE OR REPLACE TRIGGER trigger_admin_decision_events_reject_mutation
BEFORE UPDATE OR DELETE ON admin_decision_events
FOR EACH ROW EXECUTE FUNCTION fn_reject_mutation();

CREATE OR REPLACE TRIGGER trigger_admin_decision_events_reject_truncate
BEFORE TRUNCATE ON admin_decision_events
FOR EACH STATEMENT EXECUTE FUNCTION fn_reject_mutation();
