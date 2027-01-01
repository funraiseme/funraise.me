CREATE TABLE IF NOT EXISTS processor_report_checkpoints (
  provider payment_providers CONSTRAINT pk_processor_report_checkpoints PRIMARY KEY,
  next_start_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT ck_processor_report_checkpoints__minute CHECK (
    isfinite(next_start_at) AND extract(second FROM next_start_at) = 0
  )
);
COMMENT ON TABLE processor_report_checkpoints IS 'The scheduled processor check resumes interrupted settlement searches at the first uncovered minute for each provider.';
COMMENT ON COLUMN processor_report_checkpoints.provider IS 'Processor whose settlement history has been compared with the ledger.';
COMMENT ON COLUMN processor_report_checkpoints.next_start_at IS 'Inclusive start of the next unchecked window. Completed comparisons can still report discrepancies.';
