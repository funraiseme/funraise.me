CREATE OR REPLACE VIEW view_current_authorizations AS
  SELECT e.record_key, e.decision, e.operator_key
  FROM financial_authorizations a
  JOIN admin_decision_events e ON e.id = a.event_id
  JOIN users u ON u.id = e.operator_key
  LEFT JOIN user_role_versions v ON v.user_id = u.id
  WHERE u.role = 'admin' AND COALESCE(v.role_version, 0) = a.role_version
    AND NOT EXISTS (SELECT 1 FROM user_suspensions s WHERE s.user_id = u.id);

COMMENT ON VIEW view_current_authorizations IS 'Decisions made under an uninterrupted assignment of administrator authority.';
COMMENT ON COLUMN view_current_authorizations.record_key IS 'Grant or release request.';
COMMENT ON COLUMN view_current_authorizations.decision IS 'Financial decision on the request.';
COMMENT ON COLUMN view_current_authorizations.operator_key IS 'Administrator retaining this authority.';
