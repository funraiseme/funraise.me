CREATE OR REPLACE VIEW view_charity_registry AS
  SELECT charity_application_id, json_build_object(
    'modified', source_modified_at,
    'checked', checked_at,
    'digest', archive_digest,
    'stale', checked_at < now() - interval '8 days' OR source_modified_at < now() - interval '45 days',
    'name', registered_name,
    'codes', deductibility_codes
  ) AS registry
  FROM charity_registry_checks;
COMMENT ON VIEW view_charity_registry IS 'Private Publication 78 evidence and current freshness for the pending and approved charity queues.';
COMMENT ON COLUMN view_charity_registry.charity_application_id IS 'Submission to which the evidence belongs.';
COMMENT ON COLUMN view_charity_registry.registry IS 'Source and comparison times, file fingerprint, listing and freshness indicator for administrator review.';
