COMMENT ON COLUMN verified_statements.verified_at IS 'Independent report cutoff. Legacy reports use the original registration time.';
CREATE TABLE IF NOT EXISTS statement_events (
  id UUID DEFAULT uuidv7() CONSTRAINT pk_statement_events PRIMARY KEY,
  record_key UUID NOT NULL,
  operator_key UUID NOT NULL,
  statement_sha256 TEXT NOT NULL,
  verified_at TIMESTAMPTZ NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  has_mismatch BOOLEAN,
  previous_event_id UUID,
  CONSTRAINT uq_statement_events__previous_event_id UNIQUE(previous_event_id),
  CONSTRAINT ck_statement_events__digest CHECK (statement_sha256 ~ '^[a-f0-9]{64}$'),
  CONSTRAINT fk_statement_events__previous_event_id FOREIGN KEY (previous_event_id) REFERENCES statement_events (id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_statement_events__record_key_id ON statement_events (record_key, id);
COMMENT ON TABLE statement_events IS 'Registrations and worker comparison transitions for private reconciliation audits.';
COMMENT ON COLUMN statement_events.id IS 'Ordered event identifier.';
COMMENT ON COLUMN statement_events.record_key IS 'Petition being monitored.';
COMMENT ON COLUMN statement_events.operator_key IS 'Administrator who verified the source.';
COMMENT ON COLUMN statement_events.statement_sha256 IS 'Normalized external statement fingerprint.';
COMMENT ON COLUMN statement_events.verified_at IS 'Independent report cutoff when known, otherwise original registration time.';
COMMENT ON COLUMN statement_events.occurred_at IS 'Time this audit event was written.';
COMMENT ON COLUMN statement_events.has_mismatch IS 'Null for registration, true for discrepancy, false for agreement.';
COMMENT ON COLUMN statement_events.previous_event_id IS 'Previous observation or registration. Unique to deduplicate simultaneous observations.';
CREATE OR REPLACE TRIGGER trigger_statement_events_reject_mutation
BEFORE UPDATE OR DELETE ON statement_events
FOR EACH ROW EXECUTE FUNCTION fn_reject_mutation();
CREATE OR REPLACE TRIGGER trigger_statement_events_reject_truncate
BEFORE TRUNCATE ON statement_events
FOR EACH STATEMENT EXECUTE FUNCTION fn_reject_mutation();
INSERT INTO statement_events (record_key,operator_key,statement_sha256,verified_at,occurred_at)
SELECT post_id,administrator_user_id,statement_sha256,verified_at,verified_at
FROM verified_statements v WHERE NOT EXISTS (SELECT 1 FROM statement_events h WHERE h.record_key=v.post_id)
ORDER BY post_id;
