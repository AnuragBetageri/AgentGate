import type { ApprovalDecision, ApprovalRequest } from '../../domain/approval-request';

export interface ResolveToolApproval {
  readonly requesterId: string;
  readonly toolName: string;
  readonly argsHash: string;
  readonly approverRole: string;
}

export type ApprovalResolution =
  | { readonly status: 'PENDING'; readonly request: ApprovalRequest }
  | { readonly status: 'CONSUMED'; readonly request: ApprovalRequest }
  | { readonly status: 'DENIED' | 'USED'; readonly request: ApprovalRequest };

export interface DecideApprovalInput {
  readonly requestNumber: string;
  readonly actorId: string;
  readonly decision: ApprovalDecision;
  readonly comment: string;
}

export type PendingApproval = Pick<
  ApprovalRequest,
  'requestNumber' | 'toolName' | 'argsHash' | 'approverRole' | 'createdAt' | 'expiresAt'
> & { readonly requesterEmail: string };

export abstract class ApprovalRepository {
  abstract resolveToolApproval(input: ResolveToolApproval): Promise<ApprovalResolution>;
  abstract listPendingForApprover(approverId: string): Promise<PendingApproval[]>;
  abstract decide(input: DecideApprovalInput): Promise<ApprovalRequest>;
}
