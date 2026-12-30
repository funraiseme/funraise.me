CREATE TYPE payment_sweep_names AS ENUM ('statements', 'refunds', 'recovery', 'settlements');
COMMENT ON TYPE payment_sweep_names IS 'Independent recurring reconciliation scans with UUID keyset pagination.';

CREATE TABLE IF NOT EXISTS payment_sweep_cursors (
  sweep_name payment_sweep_names CONSTRAINT pk_payment_sweep_cursors PRIMARY KEY,
  cursor_record_key UUID,
  sweep_upper_bound_record_key UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT ck_payment_sweep_cursors__position CHECK (
    (cursor_record_key IS NULL AND sweep_upper_bound_record_key IS NULL)
    OR (cursor_record_key IS NOT NULL AND sweep_upper_bound_record_key IS NOT NULL
        AND cursor_record_key < sweep_upper_bound_record_key)
  )
);
COMMENT ON TABLE payment_sweep_cursors IS 'One checkpoint for each repeating worker scan. Provider and ledger operations can replay after an interruption.';
COMMENT ON COLUMN payment_sweep_cursors.sweep_name IS 'Worker scan that resumes this pass.';
COMMENT ON COLUMN payment_sweep_cursors.cursor_record_key IS 'Last processed petition or charge position. Null starts a new pass.';
COMMENT ON COLUMN payment_sweep_cursors.sweep_upper_bound_record_key IS 'Inclusive final position frozen for this pass so new rows cannot indefinitely postpone a revisit.';
COMMENT ON COLUMN payment_sweep_cursors.updated_at IS 'Last checkpoint change, compared at full precision to reject late results from another worker.';

CREATE OR REPLACE FUNCTION fn_update_updated_at() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := GREATEST(clock_timestamp(), OLD.updated_at + interval '1 microsecond');
  RETURN NEW;
END;
$$;
COMMENT ON FUNCTION fn_update_updated_at() IS 'Advance the update timestamp on each write, including writes within the same microsecond.';
CREATE OR REPLACE TRIGGER trigger_payment_sweep_cursors_updated_at
BEFORE UPDATE ON payment_sweep_cursors
FOR EACH ROW EXECUTE FUNCTION fn_update_updated_at();

INSERT INTO payment_sweep_cursors (sweep_name)
SELECT name FROM unnest(enum_range(NULL::payment_sweep_names)) AS names(name)
ORDER BY name ON CONFLICT (sweep_name) DO NOTHING;
