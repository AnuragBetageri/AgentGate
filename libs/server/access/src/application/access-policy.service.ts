import {
  evaluatePolicy,
  isToolVisible,
  type PolicyDecision,
} from '@agentgate/server-policy-engine';
import { AccessRepository } from './ports/access.repository';

export class AccessPolicyService {
  constructor(private readonly repository: AccessRepository) {}

  async evaluate(
    userId: string,
    toolName: string,
    arguments_: Readonly<Record<string, unknown>>,
  ): Promise<PolicyDecision> {
    const snapshot = await this.repository.loadPolicySnapshot(userId);
    return evaluatePolicy({
      roles: Object.keys(snapshot.roleDepths),
      roleDepths: snapshot.roleDepths,
      permissions: snapshot.permissions,
      toolName,
      arguments: arguments_,
    });
  }

  async isToolVisible(userId: string, toolName: string): Promise<boolean> {
    const snapshot = await this.repository.loadPolicySnapshot(userId);
    return isToolVisible({
      roles: Object.keys(snapshot.roleDepths),
      roleDepths: snapshot.roleDepths,
      permissions: snapshot.permissions,
      toolName,
    });
  }
}
