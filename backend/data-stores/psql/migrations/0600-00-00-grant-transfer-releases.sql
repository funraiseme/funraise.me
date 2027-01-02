ALTER TYPE admin_decisions ADD VALUE IF NOT EXISTS 'release_grant_transfer';

-- Keep the bank document off the list and public accounting queries.
-- The immutable decision records the grant UUID, operator and database timestamp.
CREATE TABLE IF NOT EXISTS grant_transfer_releases (
  event_id UUID CONSTRAINT pk_grant_transfer_releases PRIMARY KEY,
  reference TEXT NOT NULL,
  reason TEXT NOT NULL,
  evidence BYTEA NOT NULL,
  CONSTRAINT fk_grant_transfer_releases__event_id FOREIGN KEY (event_id)
    REFERENCES admin_decision_events (id) ON DELETE RESTRICT,
  CONSTRAINT uq_grant_transfer_releases__reference UNIQUE (reference),
  CONSTRAINT ck_grant_transfer_releases__reason CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  CONSTRAINT ck_grant_transfer_releases__evidence CHECK (octet_length(evidence) BETWEEN 1 AND 1048576)
);

COMMENT ON TABLE grant_transfer_releases IS 'Private bank confirmations of unpaid transfers. A release closes the grant without a payout.';
COMMENT ON COLUMN grant_transfer_releases.event_id IS 'Immutable release decision identifying the grant, administrator and time.';
COMMENT ON COLUMN grant_transfer_releases.reference IS 'Original bank reference at release, retained independently of the reservation.';
COMMENT ON COLUMN grant_transfer_releases.reason IS 'Administrator explanation of why the bank confirmed no funds moved.';
COMMENT ON COLUMN grant_transfer_releases.evidence IS 'Original private bank PDF of up to one MiB. Available only to administrators.';

CREATE OR REPLACE TRIGGER trigger_grant_transfer_releases_reject_mutation
BEFORE UPDATE OR DELETE ON grant_transfer_releases
FOR EACH ROW EXECUTE FUNCTION fn_reject_mutation();

CREATE OR REPLACE TRIGGER trigger_grant_transfer_releases_reject_truncate
BEFORE TRUNCATE ON grant_transfer_releases
FOR EACH STATEMENT EXECUTE FUNCTION fn_reject_mutation();
