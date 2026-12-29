import type { ArgumentRule, PolicyEffect, PolicyPermission } from '@agentgate/server-policy-engine';
export { parseArgumentRules } from '../argument-rules';

export interface AccessPolicySnapshot {
  readonly roleDepths: Readonly<Record<string, number>>;
  readonly permissions: readonly PolicyPermission[];
}

export interface AccessRole {
  readonly key: string;
  readonly name: string;
  readonly parentRole: string | null;
  readonly canApprove: boolean;
  readonly isAdmin: boolean;
}

export interface AccessUserRole {
  readonly role: string;
  readonly expiresAt: Date | null;
}

export interface AccessPermission extends PolicyPermission {
  readonly id: string;
}

export interface CreateAccessPermission {
  readonly role: string;
  readonly toolPattern: string;
  readonly effect: PolicyEffect;
  readonly rules: readonly ArgumentRule[];
  readonly approverRole?: string;
  readonly reason?: string;
}

export abstract class AccessRepository {
  abstract loadPolicySnapshot(userId: string, serverPrefix?: string): Promise<AccessPolicySnapshot>;
  abstract listRoles(): Promise<AccessRole[]>;
  abstract listPermissions(): Promise<AccessPermission[]>;
  abstract createPermission(permission: CreateAccessPermission): Promise<string | undefined>;
  abstract deletePermission(permissionId: string): Promise<boolean>;
  abstract listUserRoles(userId: string): Promise<AccessUserRole[]>;
  abstract assignUserRole(
    userId: string,
    roleKey: string,
    grantedBy: string,
    expiresAt: Date | null,
  ): Promise<boolean>;
  abstract revokeUserRole(userId: string, roleKey: string): Promise<boolean>;
}
