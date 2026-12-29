-- Keep optional registry evidence separate from administrator decisions. The
-- worker never updates a submission and needs no write access to verification.
CREATE TABLE IF NOT EXISTS charity_registry_checks (
  charity_application_id UUID CONSTRAINT pk_charity_registry_checks PRIMARY KEY,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  source_modified_at TIMESTAMPTZ NOT NULL,
  archive_digest TEXT NOT NULL,
  registered_name TEXT,
  deductibility_codes TEXT,
  CONSTRAINT fk_charity_registry_checks__charity_application_id FOREIGN KEY (charity_application_id)
    REFERENCES charity_applications (id) ON DELETE CASCADE,
  CONSTRAINT ck_charity_registry_checks__archive_digest CHECK (archive_digest ~ '^[a-f0-9]{64}$'),
  CONSTRAINT ck_charity_registry_checks__match CHECK ((registered_name IS NULL) = (deductibility_codes IS NULL)),
  CONSTRAINT ck_charity_registry_checks__registered_name CHECK (char_length(btrim(registered_name)) BETWEEN 1 AND 300),
  CONSTRAINT ck_charity_registry_checks__deductibility_codes CHECK (char_length(deductibility_codes) BETWEEN 1 AND 100)
);

COMMENT ON TABLE charity_registry_checks IS 'Latest successful IRS Publication 78 comparison per application for the staff charity queue. Retain with the application.';
COMMENT ON COLUMN charity_registry_checks.charity_application_id IS 'Application whose EIN was checked. A replacement submission requires its own comparison.';
COMMENT ON COLUMN charity_registry_checks.checked_at IS 'When this archive was compared to the application.';
COMMENT ON COLUMN charity_registry_checks.source_modified_at IS 'Last-Modified timestamp from the IRS archive, independent of download time.';
COMMENT ON COLUMN charity_registry_checks.archive_digest IS 'Lowercase SHA-256 of the complete IRS ZIP archive.';
COMMENT ON COLUMN charity_registry_checks.registered_name IS 'IRS name for this EIN. Null for an unlisted organization, which requires manual review.';
COMMENT ON COLUMN charity_registry_checks.deductibility_codes IS 'Original comma-separated Publication 78 codes for a listed EIN.';
