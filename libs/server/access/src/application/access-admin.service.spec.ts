import type { Clock } from '@agentgate/shared-util';
import {
  AccessAdminService,
  AccessTargetNotFoundError,
  InvalidApprovalPolicyError,
  InvalidRoleExpiryError,
} from './access-admin.service';
import type {
  AccessPermission,
  AccessPolicySnapshot,
  AccessRepository,
  AccessRole,
  CreateAccessPermission,
} from './ports/access.repository';

class FixedClock implements Clock {
  constructor(private readonly current: Date) {}
  now(): Date {
    return this.current;
  }
}

class InMemoryAccessRepository implements AccessRepository {
  readonly roles = new Set(['DEVELOPER']);
  readonly users = new Set(['user-1']);
  readonly assignments: Array<{ userId: string; roleKey: string; expiresAt: Date | null }> = [];
  readonly permissions: AccessPermission[] = [];

  loadPolicySnapshot(): Promise<AccessPolicySnapshot> {
    return Promise.resolve({ roleDepths: {}, permissions: [] });
  }
  listRoles(): Promise<AccessRole[]> {
    return Promise.resolve([]);
  }
  listPermissions(): Promise<AccessPermission[]> {
    return Promise.resolve(this.permissions);
  }
  createPermission(permission: CreateAccessPermission): Promise<string | undefined> {
    if (!this.roles.has(permission.role)) {
      return Promise.resolve(undefined);
    }
    const created: AccessPermission = { id: 'perm-1', ...permission };
    this.permissions.push(created);
    return Promise.resolve(created.id);
  }
  deletePermission(): Promise<boolean> {
    return Promise.resolve(true);
  }
  assignUserRole(
    userId: string,
    roleKey: string,
    _grantedBy: string,
    expiresAt: Date | null,
  ): Promise<boolean> {
    if (!this.users.has(userId) || !this.roles.has(roleKey)) {
      return Promise.resolve(false);
    }
    this.assignments.push({ userId, roleKey, expiresAt });
    return Promise.resolve(true);
  }
  revokeUserRole(): Promise<boolean> {
    return Promise.resolve(true);
  }
}

describe('AccessAdminService', () => {
  const now = new Date('2026-12-26T12:00:00.000Z');

  it('rejects role grant expiry at or before the injected clock time', async () => {
    const repository = new InMemoryAccessRepository();
    const service = new AccessAdminService(repository, new FixedClock(now));

    await expect(
      service.assignUserRole('user-1', 'DEVELOPER', 'admin-1', now),
    ).rejects.toBeInstanceOf(InvalidRoleExpiryError);
    expect(repository.assignments).toHaveLength(0);
  });

  it('accepts a role grant expiring after the injected clock time', async () => {
    const repository = new InMemoryAccessRepository();
    const service = new AccessAdminService(repository, new FixedClock(now));
    const expiresAt = new Date('2026-12-26T12:00:01.000Z');

    await service.assignUserRole('user-1', 'DEVELOPER', 'admin-1', expiresAt);

    expect(repository.assignments).toEqual([{ userId: 'user-1', roleKey: 'DEVELOPER', expiresAt }]);
  });

  it('throws AccessTargetNotFoundError when creating a permission for an unknown role', async () => {
    const repository = new InMemoryAccessRepository();
    const service = new AccessAdminService(repository, new FixedClock(now));

    await expect(
      service.createPermission({
        role: 'MISSING_ROLE',
        toolPattern: 'pgdemo__query',
        effect: 'ALLOW',
        rules: [],
      }),
    ).rejects.toBeInstanceOf(AccessTargetNotFoundError);
  });

  it('rejects APPROVAL_REQUIRED policies without an approver role and non-approval policies with one', async () => {
    const repository = new InMemoryAccessRepository();
    const service = new AccessAdminService(repository, new FixedClock(now));

    await expect(
      service.createPermission({
        role: 'DEVELOPER',
        toolPattern: 'pgdemo__query',
        effect: 'APPROVAL_REQUIRED',
        rules: [],
      }),
    ).rejects.toBeInstanceOf(InvalidApprovalPolicyError);

    await expect(
      service.createPermission({
        role: 'DEVELOPER',
        toolPattern: 'pgdemo__query',
        effect: 'ALLOW',
        approverRole: 'DEVELOPER',
        rules: [],
      }),
    ).rejects.toBeInstanceOf(InvalidApprovalPolicyError);
  });
});
