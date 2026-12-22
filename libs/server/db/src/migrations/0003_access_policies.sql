CREATE TABLE roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE,
  name text NOT NULL,
  parent_role_id uuid REFERENCES roles (id) ON DELETE RESTRICT,
  can_approve boolean NOT NULL DEFAULT false,
  is_admin boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (key ~ '^[A-Z][A-Z0-9_]*$'),
  CHECK (length(trim(name)) BETWEEN 1 AND 100)
);

CREATE TABLE user_roles (
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role_id uuid NOT NULL REFERENCES roles (id) ON DELETE RESTRICT,
  expires_at timestamptz,
  granted_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role_id)
);

CREATE INDEX user_roles_role_id_idx ON user_roles (role_id);
CREATE INDEX user_roles_expiry_idx ON user_roles (expires_at) WHERE expires_at IS NOT NULL;

CREATE TABLE role_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role_id uuid NOT NULL REFERENCES roles (id) ON DELETE CASCADE,
  tool_pattern text NOT NULL,
  effect text NOT NULL CHECK (effect IN ('ALLOW', 'DENY', 'APPROVAL_REQUIRED')),
  argument_rules jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(argument_rules) = 'array'),
  approver_role_id uuid REFERENCES roles (id) ON DELETE RESTRICT,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (length(trim(tool_pattern)) BETWEEN 1 AND 200),
  CHECK (effect = 'APPROVAL_REQUIRED' OR approver_role_id IS NULL)
);

CREATE INDEX role_permissions_role_id_idx ON role_permissions (role_id);

CREATE FUNCTION reject_role_inheritance_cycle() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  closes_cycle boolean;
BEGIN
  IF NEW.parent_role_id IS NULL THEN
    RETURN NEW;
  END IF;

  WITH RECURSIVE ancestors(role_id, path) AS (
    SELECT NEW.parent_role_id, ARRAY[NEW.parent_role_id]
    UNION ALL
    SELECT parent.parent_role_id, ancestors.path || parent.parent_role_id
    FROM roles parent
    JOIN ancestors ON parent.id = ancestors.role_id
    WHERE parent.parent_role_id IS NOT NULL
      AND NOT parent.parent_role_id = ANY(ancestors.path)
  )
  SELECT EXISTS (SELECT 1 FROM ancestors WHERE role_id = NEW.id)
  INTO closes_cycle;

  IF closes_cycle THEN
    RAISE EXCEPTION 'Role inheritance cannot contain a cycle'
      USING ERRCODE = '23514', CONSTRAINT = 'roles_no_inheritance_cycle';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER roles_reject_inheritance_cycle
BEFORE INSERT OR UPDATE OF parent_role_id ON roles
FOR EACH ROW EXECUTE FUNCTION reject_role_inheritance_cycle();

CREATE FUNCTION notify_access_changed() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM pg_notify('access_changed', TG_TABLE_NAME);
  RETURN NULL;
END;
$$;

CREATE TRIGGER roles_access_changed
AFTER INSERT OR UPDATE OR DELETE ON roles
FOR EACH STATEMENT EXECUTE FUNCTION notify_access_changed();

CREATE TRIGGER user_roles_access_changed
AFTER INSERT OR UPDATE OR DELETE ON user_roles
FOR EACH STATEMENT EXECUTE FUNCTION notify_access_changed();

CREATE TRIGGER role_permissions_access_changed
AFTER INSERT OR UPDATE OR DELETE ON role_permissions
FOR EACH STATEMENT EXECUTE FUNCTION notify_access_changed();

INSERT INTO roles (key, name, can_approve, is_admin) VALUES
  ('INTERN', 'Intern', false, false),
  ('ENG_MANAGER', 'Engineering Manager', true, false),
  ('DBA', 'DBA / SRE', true, false),
  ('SECURITY_ADMIN', 'Security Admin', true, true);

INSERT INTO roles (key, name, parent_role_id)
SELECT 'DEVELOPER', 'Developer', id FROM roles WHERE key = 'INTERN';

INSERT INTO roles (key, name, parent_role_id, can_approve)
SELECT 'LEAD_DEVELOPER', 'Lead Developer', id, true FROM roles WHERE key = 'DEVELOPER';

INSERT INTO role_permissions (role_id, tool_pattern, effect, argument_rules, approver_role_id)
SELECT roles.id, policies.tool_pattern, policies.effect, policies.argument_rules::jsonb, approver.id
FROM (VALUES
  ('INTERN', 'github__get*', 'ALLOW', '[]', NULL),
  ('INTERN', 'github__list*', 'ALLOW', '[]', NULL),
  ('INTERN', 'github__search*', 'ALLOW', '[]', NULL),
  ('INTERN', 'github__merge_pull_request', 'DENY', '[]', NULL),
  ('INTERN', 'pgprod__*', 'DENY', '[]', NULL),
  ('INTERN', 'pgstaging__query', 'ALLOW', '[{"argument":"sql","operator":"SQL_STATEMENT_IN","value":["SELECT"]}]', NULL),
  ('INTERN', 'tickets__get*', 'ALLOW', '[]', NULL),
  ('INTERN', 'tickets__comment*', 'ALLOW', '[]', NULL),
  ('DEVELOPER', 'github__*pull_request*', 'ALLOW', '[]', NULL),
  ('DEVELOPER', 'github__merge_pull_request', 'ALLOW', '[]', NULL),
  ('DEVELOPER', 'github__merge_pull_request', 'APPROVAL_REQUIRED', '[{"argument":"base","operator":"ARG_EQUALS","value":"main"}]', 'LEAD_DEVELOPER'),
  ('DEVELOPER', 'pgstaging__*', 'ALLOW', '[]', NULL),
  ('DEVELOPER', 'tickets__*', 'ALLOW', '[]', NULL),
  ('LEAD_DEVELOPER', 'github__*', 'ALLOW', '[]', NULL),
  ('LEAD_DEVELOPER', 'pgstaging__*', 'ALLOW', '[]', NULL),
  ('LEAD_DEVELOPER', 'pgprod__query', 'ALLOW', '[{"argument":"sql","operator":"SQL_STATEMENT_IN","value":["SELECT"]}]', NULL),
  ('LEAD_DEVELOPER', 'tickets__*', 'ALLOW', '[]', NULL),
  ('ENG_MANAGER', 'github__get*', 'ALLOW', '[]', NULL),
  ('ENG_MANAGER', 'github__list*', 'ALLOW', '[]', NULL),
  ('ENG_MANAGER', 'github__search*', 'ALLOW', '[]', NULL),
  ('ENG_MANAGER', 'tickets__*', 'ALLOW', '[]', NULL),
  ('DBA', 'github__get*', 'ALLOW', '[]', NULL),
  ('DBA', 'github__list*', 'ALLOW', '[]', NULL),
  ('DBA', 'github__search*', 'ALLOW', '[]', NULL),
  ('DBA', 'pgstaging__*', 'ALLOW', '[]', NULL),
  ('DBA', 'pgprod__query', 'ALLOW', '[{"argument":"sql","operator":"SQL_STATEMENT_IN","value":["SELECT","INSERT","UPDATE"]}]', NULL),
  ('DBA', 'pgprod__query', 'APPROVAL_REQUIRED', '[{"argument":"sql","operator":"SQL_STATEMENT_IN","value":["DELETE","DROP","TRUNCATE"]}]', 'DBA'),
  ('DBA', 'tickets__*', 'ALLOW', '[]', NULL),
  ('SECURITY_ADMIN', 'github__get*', 'ALLOW', '[]', NULL),
  ('SECURITY_ADMIN', 'github__list*', 'ALLOW', '[]', NULL),
  ('SECURITY_ADMIN', 'github__search*', 'ALLOW', '[]', NULL),
  ('SECURITY_ADMIN', 'tickets__get*', 'ALLOW', '[]', NULL)
) AS policies(role_key, tool_pattern, effect, argument_rules, approver_role_key)
JOIN roles ON roles.key = policies.role_key
LEFT JOIN roles approver ON approver.key = policies.approver_role_key;
