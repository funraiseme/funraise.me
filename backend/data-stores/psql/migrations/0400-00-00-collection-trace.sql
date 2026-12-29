CREATE TABLE IF NOT EXISTS collection_traces (
  petition_id UUID CONSTRAINT pk_collection_traces PRIMARY KEY,
  trace_parent TEXT NOT NULL,
  CONSTRAINT fk_collection_traces__petition_id FOREIGN KEY (petition_id)
    REFERENCES collection_requests (petition_id) ON DELETE CASCADE,
  CONSTRAINT ck_collection_traces__trace_parent CHECK (trace_parent ~ '^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$')
);

COMMENT ON TABLE collection_traces IS 'Optional dispatcher context retained with each collection request. Legacy requests have no trace.';
COMMENT ON COLUMN collection_traces.petition_id IS 'Petition identifying the associated collection request.';
COMMENT ON COLUMN collection_traces.trace_parent IS 'API span for diagnostics only, never an authorization or idempotency key.';
