CREATE TABLE mcp_servers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  prefix text NOT NULL UNIQUE,
  environment text NOT NULL CHECK (environment IN ('development', 'staging', 'production')),
  transport text NOT NULL CHECK (transport IN ('http', 'stdio')),
  configuration jsonb NOT NULL CHECK (jsonb_typeof(configuration) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (length(trim(name)) BETWEEN 1 AND 100),
  CHECK (prefix ~ '^[a-z][a-z0-9_-]{1,31}$'),
  CHECK (position('__' in prefix) = 0),
  CHECK (
    (transport = 'http' AND configuration ? 'url')
    OR (transport = 'stdio' AND configuration ? 'command' AND configuration ? 'args')
  )
);

CREATE TABLE mcp_server_credentials (
  server_id uuid PRIMARY KEY REFERENCES mcp_servers (id) ON DELETE CASCADE,
  ciphertext bytea NOT NULL,
  nonce bytea NOT NULL CHECK (octet_length(nonce) = 12),
  auth_tag bytea NOT NULL CHECK (octet_length(auth_tag) = 16),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE mcp_tools (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  server_id uuid NOT NULL REFERENCES mcp_servers (id) ON DELETE CASCADE,
  name text NOT NULL,
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
  enabled boolean NOT NULL DEFAULT false,
  risk_level text CHECK (risk_level IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  discovered_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (server_id, name),
  CHECK (NOT enabled OR risk_level IS NOT NULL),
  CHECK (length(name) BETWEEN 1 AND 128)
);

CREATE INDEX mcp_tools_enabled_server_idx ON mcp_tools (server_id, name) WHERE enabled;
CREATE INDEX mcp_servers_environment_idx ON mcp_servers (environment);
