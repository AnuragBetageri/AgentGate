CREATE TABLE audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id text NOT NULL,
  server_prefix text NOT NULL,
  tool_name text NOT NULL,
  decision text NOT NULL CHECK (decision IN ('allow', 'deny')),
  outcome text NOT NULL CHECK (outcome IN ('success', 'failure')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX audit_events_created_at_idx ON audit_events (created_at DESC);
CREATE INDEX audit_events_agent_created_at_idx ON audit_events (agent_id, created_at DESC);
