CREATE OR REPLACE VIEW view_pending_grants AS
  SELECT g.id, g.charge_id, g.usd_minor_units, g.charity_verified_at, g.verification_reference,
    g.requested_by_user_id, g.approved_at,
    requester.record_key IS NULL OR (g.approved_at IS NOT NULL AND approver.record_key IS NULL) AS stale
  FROM grant_requests g
  LEFT JOIN view_current_authorizations requester ON requester.record_key = g.id
    AND requester.decision = 'request_grant' AND requester.operator_key = g.requested_by_user_id
  LEFT JOIN view_current_authorizations approver ON approver.record_key = g.id
    AND approver.decision = 'approve_grant' AND approver.operator_key = g.approved_by_user_id
  WHERE g.cancelled_at IS NULL AND g.entry_id IS NULL;

COMMENT ON VIEW view_pending_grants IS 'Outstanding grant decisions including those needing cancellation after role changes.';
COMMENT ON COLUMN view_pending_grants.id IS 'Grant request identifier.';
COMMENT ON COLUMN view_pending_grants.charge_id IS 'Settled donation behind this request.';
COMMENT ON COLUMN view_pending_grants.usd_minor_units IS 'Proposed amount in USD cents.';
COMMENT ON COLUMN view_pending_grants.charity_verified_at IS 'Charity verification in force when requested.';
COMMENT ON COLUMN view_pending_grants.verification_reference IS 'Private verification reference.';
COMMENT ON COLUMN view_pending_grants.requested_by_user_id IS 'Administrator proposing the grant.';
COMMENT ON COLUMN view_pending_grants.approved_at IS 'Approval timestamp retained even after a role change.';
COMMENT ON COLUMN view_pending_grants.stale IS 'An administrator no longer holds the authority used to request or approve this grant.';
