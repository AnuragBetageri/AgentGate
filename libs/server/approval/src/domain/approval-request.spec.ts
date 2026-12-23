import {
  ApprovalTransitionError,
  consumeApprovalRequest,
  decideApprovalRequest,
  type ApprovalRequest,
} from './approval-request';

const pendingRequest: ApprovalRequest = {
  requestNumber: '17',
  requesterId: 'requester-1',
  toolName: 'pgprod__query',
  argsHash: 'a'.repeat(64),
  approverRole: 'DBA',
  status: 'PENDING',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  expiresAt: new Date('2026-01-01T00:30:00Z'),
  decidedBy: null,
  decisionComment: null,
  usedAt: null,
};

describe('approval request transitions', () => {
  it.each([
    ['APPROVE', 'APPROVED'],
    ['DENY', 'DENIED'],
  ] as const)('transitions PENDING to %s', (decision, expectedStatus) => {
    expect(
      decideApprovalRequest(
        pendingRequest,
        'approver-1',
        decision,
        'Reviewed',
        new Date('2026-01-01T00:01:00Z'),
      ),
    ).toMatchObject({
      status: expectedStatus,
      decidedBy: 'approver-1',
      decisionComment: 'Reviewed',
    });
  });

  it('rejects self-approval, repeated decisions, and expired requests', () => {
    expect(() =>
      decideApprovalRequest(
        pendingRequest,
        pendingRequest.requesterId,
        'APPROVE',
        'Self approval attempt',
        new Date('2026-01-01T00:01:00Z'),
      ),
    ).toThrow(
      new ApprovalTransitionError('self_approval', 'Requesters cannot approve their own requests'),
    );

    expect(() =>
      decideApprovalRequest(
        { ...pendingRequest, status: 'APPROVED' },
        'approver-1',
        'DENY',
        'Repeated decision',
        new Date('2026-01-01T00:01:00Z'),
      ),
    ).toThrow(
      new ApprovalTransitionError('not_pending', 'Approval request has already been decided'),
    );

    expect(() =>
      decideApprovalRequest(
        pendingRequest,
        'approver-1',
        'APPROVE',
        'Expired request',
        new Date('2026-01-01T00:30:00Z'),
      ),
    ).toThrow(new ApprovalTransitionError('expired', 'Approval request has expired'));
  });

  it('allows one exact retry to consume an approval and rejects mismatched or repeated use', () => {
    const approved: ApprovalRequest = {
      ...pendingRequest,
      status: 'APPROVED',
      decidedBy: 'approver-1',
    };
    const used = consumeApprovalRequest(
      approved,
      pendingRequest.requesterId,
      pendingRequest.toolName,
      pendingRequest.argsHash,
      new Date('2026-01-01T00:02:00Z'),
    );
    expect(used).toMatchObject({ status: 'USED', usedAt: new Date('2026-01-01T00:02:00Z') });

    expect(() =>
      consumeApprovalRequest(
        approved,
        pendingRequest.requesterId,
        'other__tool',
        pendingRequest.argsHash,
        new Date('2026-01-01T00:02:00Z'),
      ),
    ).toThrow(
      new ApprovalTransitionError('mismatch', 'Approval request does not match this tool call'),
    );
    expect(() =>
      consumeApprovalRequest(
        used,
        pendingRequest.requesterId,
        pendingRequest.toolName,
        pendingRequest.argsHash,
        new Date('2026-01-01T00:02:00Z'),
      ),
    ).toThrow(
      new ApprovalTransitionError('not_approved', 'Approval request is not available for use'),
    );
  });
});
