CREATE TABLE access_teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE CHECK (length(trim(name)) BETWEEN 1 AND 100)
);

CREATE TABLE access_team_members (
  team_id uuid NOT NULL REFERENCES access_teams (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  can_approve boolean NOT NULL DEFAULT false,
  PRIMARY KEY (team_id, user_id)
);

ALTER TABLE mcp_servers ADD COLUMN owner_team_id uuid REFERENCES access_teams (id);

CREATE TABLE temporary_access_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role_id uuid NOT NULL REFERENCES roles (id),
  team_id uuid REFERENCES access_teams (id),
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  minutes integer NOT NULL CHECK (minutes BETWEEN 15 AND 480),
  requested_at timestamptz NOT NULL DEFAULT now(),
  decide_by timestamptz NOT NULL DEFAULT now() + interval '24 hours',
  decision text CHECK (decision IN ('APPROVE', 'DENY')),
  decided_by uuid REFERENCES users (id),
  decided_at timestamptz,
  expires_at timestamptz,
  CHECK (decided_by IS NULL OR decided_by <> user_id),
  CHECK ((decision IS NULL) = (decided_at IS NULL)),
  CHECK ((decision IS NULL) = (decided_by IS NULL)),
  CHECK ((decision IS NOT DISTINCT FROM 'APPROVE') = (expires_at IS NOT NULL))
);

CREATE INDEX temporary_access_requests_user_idx ON temporary_access_requests (user_id, expires_at);
CREATE INDEX temporary_access_requests_team_idx ON temporary_access_requests (team_id, decide_by)
  WHERE decision IS NULL;

CREATE TABLE gateway_rate_counters (
  scope text PRIMARY KEY,
  window_start timestamptz NOT NULL,
  hits integer NOT NULL CHECK (hits > 0)
);
