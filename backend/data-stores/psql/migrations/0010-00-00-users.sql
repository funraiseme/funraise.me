DO $$ BEGIN
  CREATE TYPE user_roles AS ENUM ('member', 'moderator', 'staff', 'admin');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS users (
  id UUID DEFAULT uuidv7() CONSTRAINT pk_users PRIMARY KEY,
  role user_roles NOT NULL DEFAULT 'member'
);

COMMENT ON TABLE users IS 'Account identities used for post authorship, pledges and staff authorization.';
COMMENT ON COLUMN users.id IS 'UUIDv7 identifying the account.';
COMMENT ON COLUMN users.role IS 'Current platform role checked when approving completion or requesting collection.';

CREATE TABLE IF NOT EXISTS completion_permissions (
  role user_roles CONSTRAINT pk_completion_permissions PRIMARY KEY,
  is_enabled BOOLEAN NOT NULL,
  updated_by_id UUID,
  CONSTRAINT ck_completion_permissions__staff_roles CHECK (role IN ('staff', 'moderator', 'admin')),
  CONSTRAINT ck_completion_permissions__admin_enabled CHECK (role <> 'admin' OR is_enabled),
  CONSTRAINT fk_completion_permissions__updated_by_id FOREIGN KEY (updated_by_id) REFERENCES users (id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_completion_permissions__updated_by_id ON completion_permissions (updated_by_id);

COMMENT ON TABLE completion_permissions IS 'Current permission to verify a petition. Collection remains restricted to administrators.';
COMMENT ON COLUMN completion_permissions.role IS 'Staff role eligible to receive this permission.';
COMMENT ON COLUMN completion_permissions.is_enabled IS 'Whether users holding this role may currently approve completion.';
COMMENT ON COLUMN completion_permissions.updated_by_id IS 'Last administrator to update the permission. Null for initial settings.';

INSERT INTO completion_permissions (role, is_enabled)
VALUES ('admin', TRUE), ('moderator', FALSE), ('staff', FALSE)
ON CONFLICT (role) DO NOTHING;
