ALTER TYPE admin_decisions ADD VALUE IF NOT EXISTS 'resolve_processor_issue';

CREATE TABLE IF NOT EXISTS processor_report_statuses (
  checkpoint_provider payment_providers CONSTRAINT pk_processor_report_statuses PRIMARY KEY,
  last_attempt_at TIMESTAMPTZ NOT NULL,
  last_checked_at TIMESTAMPTZ,
  is_complete BOOLEAN NOT NULL,
  CONSTRAINT fk_processor_report_statuses__checkpoint_provider FOREIGN KEY (checkpoint_provider)
    REFERENCES processor_report_checkpoints(provider) ON DELETE CASCADE
);
COMMENT ON TABLE processor_report_statuses IS 'Outcome of the most recent processor report sweep for each checkpoint.';
COMMENT ON COLUMN processor_report_statuses.checkpoint_provider IS 'Processor owning the checkpoint.';
COMMENT ON COLUMN processor_report_statuses.last_attempt_at IS 'Start of the newest finished sweep, including failed searches.';
COMMENT ON COLUMN processor_report_statuses.last_checked_at IS 'Start of the latest sweep to complete all requested comparisons, even with differences.';
COMMENT ON COLUMN processor_report_statuses.is_complete IS 'Whether every requested window in the latest attempt was compared.';

CREATE TABLE IF NOT EXISTS processor_discrepancies (
  id UUID DEFAULT uuidv7() CONSTRAINT pk_processor_discrepancies PRIMARY KEY,
  event_reference TEXT NOT NULL,
  kind ledger_kinds NOT NULL,
  expected_minor_units BIGINT NOT NULL,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  resolved_at TIMESTAMPTZ,
  note TEXT,
  CONSTRAINT ck_processor_discrepancies__amount CHECK (expected_minor_units >= 0),
  CONSTRAINT ck_processor_discrepancies__kind CHECK (kind IN ('settlement','refund')),
  CONSTRAINT ck_processor_discrepancies__resolution CHECK (
    (resolved_at IS NULL AND note IS NULL) OR
    (resolved_at IS NOT NULL AND note IS NOT NULL AND length(trim(note)) BETWEEN 1 AND 500))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_processor_discrepancies__open
  ON processor_discrepancies (event_reference, expected_minor_units) WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_processor_discrepancies__status_id
  ON processor_discrepancies ((resolved_at IS NOT NULL), id);
COMMENT ON TABLE processor_discrepancies IS 'Internal observations of processor rows without a matching ledger movement. Resolution never moves funds.';
COMMENT ON COLUMN processor_discrepancies.id IS 'Ordered case identifier.';
COMMENT ON COLUMN processor_discrepancies.event_reference IS 'Normalized settlement or credit reference used to compare the statement.';
COMMENT ON COLUMN processor_discrepancies.kind IS 'Expected movement type.';
COMMENT ON COLUMN processor_discrepancies.expected_minor_units IS 'Processor amount in USD cents.';
COMMENT ON COLUMN processor_discrepancies.first_seen_at IS 'Initial mismatch detection.';
COMMENT ON COLUMN processor_discrepancies.last_seen_at IS 'Most recent detection while open.';
COMMENT ON COLUMN processor_discrepancies.resolved_at IS 'Time an administrator closed the case.';
COMMENT ON COLUMN processor_discrepancies.note IS 'Private investigation outcome.';
