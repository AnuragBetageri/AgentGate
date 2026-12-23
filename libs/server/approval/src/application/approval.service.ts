import {
  ConflictException,
  ForbiddenException,
  GoneException,
  NotFoundException,
} from '@nestjs/common';
import {
  ApprovalRequestNotFoundError,
  ApprovalRoleRequiredError,
  ApprovalTransitionError,
  type ApprovalDecision,
} from '../domain/approval-request';
import {
  ApprovalRepository,
  type ApprovalResolution,
  type PendingApproval,
} from './ports/approval.repository';
import { hashToolArguments } from './approval-arguments';

export class ApprovalService {
  constructor(private readonly repository: ApprovalRepository) {}

  resolveToolCall(
    requesterId: string,
    toolName: string,
    arguments_: Readonly<Record<string, unknown>>,
    approverRole: string,
  ): Promise<ApprovalResolution> {
    return this.repository.resolveToolApproval({
      requesterId,
      toolName,
      argsHash: hashToolArguments(arguments_),
      approverRole,
    });
  }

  listPending(approverId: string): Promise<PendingApproval[]> {
    return this.repository.listPendingForApprover(approverId);
  }

  async decide(
    requestNumber: string,
    actorId: string,
    decision: ApprovalDecision,
    comment: string,
  ) {
    try {
      return await this.repository.decide({ requestNumber, actorId, decision, comment });
    } catch (error) {
      if (error instanceof ApprovalRequestNotFoundError) {
        throw new NotFoundException(error.message);
      }
      if (error instanceof ApprovalRoleRequiredError) {
        throw new ForbiddenException(error.message);
      }
      if (error instanceof ApprovalTransitionError) {
        if (error.code === 'self_approval') {
          throw new ForbiddenException(error.message);
        }
        if (error.code === 'expired') {
          throw new GoneException(error.message);
        }
        throw new ConflictException(error.message);
      }
      throw error;
    }
  }
}
