CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  password_hash text NOT NULL,
  console_role text NOT NULL CHECK (console_role IN ('admin', 'approver', 'member')),
  is_active boolean NOT NULL DEFAULT true,
  must_change_password boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (length(trim(email)) > 0),
  CHECK (length(password_hash) > 0)
);

CREATE UNIQUE INDEX users_email_lower_idx ON users (lower(email));

CREATE TABLE console_sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX console_sessions_user_id_idx ON console_sessions (user_id);
CREATE INDEX console_sessions_expires_at_idx ON console_sessions (expires_at);

CREATE TABLE agent_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name text NOT NULL,
  token_hash char(64) NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CHECK (length(trim(name)) BETWEEN 1 AND 100),
  CHECK (token_hash ~ '^[0-9a-f]{64}$')
);

CREATE INDEX agent_tokens_user_created_idx ON agent_tokens (user_id, created_at DESC);
CREATE INDEX agent_tokens_expiry_idx ON agent_tokens (expires_at) WHERE revoked_at IS NULL;
