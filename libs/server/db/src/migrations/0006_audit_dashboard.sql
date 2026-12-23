ALTER TABLE audit_events
  ADD COLUMN token_id uuid,
  ADD COLUMN reason text NOT NULL DEFAULT 'Legacy event; reason not recorded',
  ADD COLUMN latency_ms integer NOT NULL DEFAULT 0 CHECK (latency_ms >= 0);

CREATE INDEX audit_events_token_created_idx ON audit_events (token_id, created_at DESC);
CREATE INDEX audit_events_decision_created_idx ON audit_events (decision, created_at DESC);
CREATE INDEX audit_events_tool_created_idx ON audit_events (tool_name, created_at DESC);

CREATE FUNCTION reject_audit_event_mutation() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only'
    USING ERRCODE = '42501', CONSTRAINT = 'audit_events_append_only';
END;
$$;

CREATE TRIGGER audit_events_reject_row_mutation
BEFORE UPDATE OR DELETE ON audit_events
FOR EACH ROW EXECUTE FUNCTION reject_audit_event_mutation();

CREATE TRIGGER audit_events_reject_truncate
BEFORE TRUNCATE ON audit_events
FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_event_mutation();

REVOKE UPDATE, DELETE, TRUNCATE ON audit_events FROM PUBLIC;
