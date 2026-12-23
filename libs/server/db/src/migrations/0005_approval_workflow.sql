ALTER TABLE audit_events
  DROP CONSTRAINT audit_events_decision_check,
  DROP CONSTRAINT audit_events_outcome_check,
  ADD CONSTRAINT audit_events_decision_check
    CHECK (decision IN ('allow', 'deny', 'approval_required')),
  ADD CONSTRAINT audit_events_outcome_check
    CHECK (outcome IN ('success', 'failure', 'pending'));

ALTER TABLE role_permissions
  ADD CONSTRAINT role_permissions_approval_requires_approver
    CHECK (effect <> 'APPROVAL_REQUIRED' OR approver_role_id IS NOT NULL);

CREATE TABLE approval_requests (
  request_number bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  requester_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  tool_name text NOT NULL CHECK (length(trim(tool_name)) BETWEEN 1 AND 200),
  args_hash char(64) NOT NULL CHECK (args_hash ~ '^[0-9a-f]{64}$'),
  approver_role_id uuid NOT NULL REFERENCES roles (id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'APPROVED', 'DENIED', 'USED', 'EXPIRED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '30 minutes',
  decided_by uuid REFERENCES users (id) ON DELETE RESTRICT,
  decision_comment text CHECK (decision_comment IS NULL OR length(decision_comment) <= 1000),
  used_at timestamptz,
  CONSTRAINT approval_requests_no_self_approval
    CHECK (decided_by IS NULL OR decided_by <> requester_id),
  CHECK (
    (status = 'PENDING' AND decided_by IS NULL AND used_at IS NULL)
    OR (status = 'EXPIRED' AND decided_by IS NULL AND used_at IS NULL)
    OR (status IN ('APPROVED', 'DENIED') AND decided_by IS NOT NULL AND used_at IS NULL)
    OR (status = 'USED' AND decided_by IS NOT NULL AND used_at IS NOT NULL)
  ),
  CONSTRAINT approval_requests_decision_comment_required
    CHECK (
      status IN ('PENDING', 'EXPIRED')
      OR (decision_comment IS NOT NULL AND length(trim(decision_comment)) > 0)
    )
);

CREATE UNIQUE INDEX approval_requests_active_identity_idx
  ON approval_requests (requester_id, tool_name, args_hash, approver_role_id)
  WHERE status IN ('PENDING', 'APPROVED', 'DENIED', 'USED');

CREATE INDEX approval_requests_pending_role_idx
  ON approval_requests (approver_role_id, created_at)
  WHERE status = 'PENDING';
