import {
  evaluatePolicy,
  isToolVisible,
  type PolicyDecision,
} from '@agentgate/server-policy-engine';
import { AccessRepository, type AccessPolicySnapshot } from './ports/access.repository';

export class AccessPolicyService {
  constructor(private readonly repository: AccessRepository) {}

  async evaluate(
    userId: string,
    toolName: string,
    arguments_: Readonly<Record<string, unknown>>,
  ): Promise<PolicyDecision> {
    const snapshot = await this.repository.loadPolicySnapshot(userId, toolName.split('__', 1)[0]);
    return evaluatePolicy({
      roles: Object.keys(snapshot.roleDepths),
      roleDepths: snapshot.roleDepths,
      permissions: snapshot.permissions,
      toolName,
      arguments: arguments_,
    });
  }

  async isToolVisible(userId: string, toolName: string): Promise<boolean> {
    return (await this.visibleTools(userId, [toolName])).has(toolName);
  }

  async visibleTools(userId: string, toolNames: readonly string[]): Promise<ReadonlySet<string>> {
    const snapshots = new Map<string | undefined, AccessPolicySnapshot>();
    const visible = new Set<string>();
    for (const toolName of toolNames) {
      const prefix = toolName.split('__', 1)[0];
      let snapshot = snapshots.get(prefix);
      if (snapshot === undefined) {
        snapshot = await this.repository.loadPolicySnapshot(userId, prefix);
        snapshots.set(prefix, snapshot);
      }
      if (
        isToolVisible({
          roles: Object.keys(snapshot.roleDepths),
          roleDepths: snapshot.roleDepths,
          permissions: snapshot.permissions,
          toolName,
        })
      ) {
        visible.add(toolName);
      }
    }
    return visible;
  }
}
