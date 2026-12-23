export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'DENIED' | 'USED' | 'EXPIRED';
export type ApprovalDecision = 'APPROVE' | 'DENY';

export interface ApprovalRequest {
  readonly requestNumber: string;
  readonly requesterId: string;
  readonly toolName: string;
  readonly argsHash: string;
  readonly approverRole: string;
  readonly status: ApprovalStatus;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly decidedBy: string | null;
  readonly decisionComment: string | null;
  readonly usedAt: Date | null;
}

export class ApprovalTransitionError extends Error {
  constructor(
    readonly code: 'self_approval' | 'not_pending' | 'expired' | 'not_approved' | 'mismatch',
    message: string,
  ) {
    super(message);
    this.name = 'ApprovalTransitionError';
  }
}

export class ApprovalRequestNotFoundError extends Error {
  constructor() {
    super('Approval request not found');
    this.name = 'ApprovalRequestNotFoundError';
  }
}

export class ApprovalRoleRequiredError extends Error {
  constructor() {
    super('The user does not hold the required approver role');
    this.name = 'ApprovalRoleRequiredError';
  }
}

export function decideApprovalRequest(
  request: ApprovalRequest,
  actorId: string,
  decision: ApprovalDecision,
  comment: string,
  now: Date,
): ApprovalRequest {
  if (request.requesterId === actorId) {
    throw new ApprovalTransitionError(
      'self_approval',
      'Requesters cannot approve their own requests',
    );
  }
  if (request.status !== 'PENDING') {
    throw new ApprovalTransitionError('not_pending', 'Approval request has already been decided');
  }
  if (request.expiresAt.getTime() <= now.getTime()) {
    throw new ApprovalTransitionError('expired', 'Approval request has expired');
  }

  return {
    ...request,
    status: decision === 'APPROVE' ? 'APPROVED' : 'DENIED',
    decidedBy: actorId,
    decisionComment: comment,
  };
}

export function consumeApprovalRequest(
  request: ApprovalRequest,
  requesterId: string,
  toolName: string,
  argsHash: string,
  now: Date,
): ApprovalRequest {
  if (
    request.requesterId !== requesterId ||
    request.toolName !== toolName ||
    request.argsHash !== argsHash
  ) {
    throw new ApprovalTransitionError('mismatch', 'Approval request does not match this tool call');
  }
  if (request.status !== 'APPROVED') {
    throw new ApprovalTransitionError('not_approved', 'Approval request is not available for use');
  }

  return { ...request, status: 'USED', usedAt: now };
}
