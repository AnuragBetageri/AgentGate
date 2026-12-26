import type { ArgumentRule, PolicyEffect, PolicyPermission } from '@agentgate/server-policy-engine';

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
  abstract loadPolicySnapshot(userId: string): Promise<AccessPolicySnapshot>;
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

export function parseArgumentRules(value: unknown): readonly ArgumentRule[] {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  if (!Array.isArray(parsed)) {
    throw new TypeError('Stored policy argument rules must be an array');
  }

  return parsed.map((entry: unknown): ArgumentRule => {
    if (typeof entry !== 'object' || entry === null || !('argument' in entry)) {
      throw new TypeError('Stored policy argument rule is malformed');
    }

    const rule = entry as Record<string, unknown>;
    if (typeof rule['argument'] !== 'string') {
      throw new TypeError('Stored policy argument name must be a string');
    }
    if (rule['operator'] === 'ARG_EQUALS') {
      return {
        argument: rule['argument'],
        operator: 'ARG_EQUALS',
        value: rule['value'],
      };
    }
    if (
      rule['operator'] === 'SQL_STATEMENT_IN' &&
      Array.isArray(rule['value']) &&
      rule['value'].every((item) => typeof item === 'string')
    ) {
      return {
        argument: rule['argument'],
        operator: 'SQL_STATEMENT_IN',
        value: rule['value'],
      };
    }
    throw new TypeError('Stored policy argument rule has an unsupported operator or value');
  });
}
