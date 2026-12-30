-- Version zero is implicit until the first role transition.
CREATE TABLE IF NOT EXISTS user_role_versions (
  user_id UUID CONSTRAINT pk_user_role_versions PRIMARY KEY,
  role_version INTEGER NOT NULL,
  CONSTRAINT fk_user_role_versions__user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);
COMMENT ON TABLE user_role_versions IS 'Current role generation for accounts whose roles have changed.';
COMMENT ON COLUMN user_role_versions.user_id IS 'Account with at least one role change.';
COMMENT ON COLUMN user_role_versions.role_version IS 'Incremented by each role transition, even if a previous role is restored.';

CREATE OR REPLACE FUNCTION fn_update_role_version() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO user_role_versions (user_id, role_version) VALUES (NEW.id, 1)
    ON CONFLICT (user_id) DO UPDATE SET role_version = user_role_versions.role_version + 1;
  RETURN NEW;
END;
$$;
COMMENT ON FUNCTION fn_update_role_version() IS 'Invalidate earlier authority even if the same role is granted again.';

CREATE OR REPLACE TRIGGER trigger_users_update_role_version
AFTER UPDATE OF role ON users
FOR EACH ROW WHEN (OLD.role IS DISTINCT FROM NEW.role)
EXECUTE FUNCTION fn_update_role_version();

-- Retain alongside the private audit trail. Legacy decisions have no recorded
-- version and must be proposed again before granting or releasing a hold.
CREATE TABLE IF NOT EXISTS financial_authorizations (
  event_id UUID CONSTRAINT pk_financial_authorizations PRIMARY KEY,
  role_version INTEGER NOT NULL,
  CONSTRAINT fk_financial_authorizations__event_id FOREIGN KEY (event_id)
    REFERENCES admin_decision_events (id) ON DELETE RESTRICT
);
COMMENT ON TABLE financial_authorizations IS 'Authority attached to private financial decisions, retained indefinitely with audit events.';
COMMENT ON COLUMN financial_authorizations.event_id IS 'Original grant or release decision identifying the request and administrator.';
COMMENT ON COLUMN financial_authorizations.role_version IS 'Role generation recorded while the administrator was locked.';
