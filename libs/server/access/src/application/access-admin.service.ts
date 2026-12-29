import type { Clock } from '@agentgate/shared-util';
import type {
  AccessPermission,
  AccessRepository,
  AccessRole,
  AccessUserRole,
  CreateAccessPermission,
} from './ports/access.repository';

export class AccessError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class InvalidRoleExpiryError extends AccessError {
  constructor() {
    super('Role grant expiry must be in the future', 'ACCESS_INVALID_ROLE_EXPIRY');
  }
}

export class InvalidApprovalPolicyError extends AccessError {
  constructor() {
    super(
      'Approval policies require an approver role; other policies must not specify one',
      'ACCESS_INVALID_APPROVAL_POLICY',
    );
  }
}

export class AccessTargetNotFoundError extends AccessError {
  constructor(message: string) {
    super(message, 'ACCESS_NOT_FOUND');
  }
}

export class AccessAdminService {
  constructor(
    private readonly repository: AccessRepository,
    private readonly clock: Clock,
  ) {}

  listRoles(): Promise<AccessRole[]> {
    return this.repository.listRoles();
  }

  listPermissions(): Promise<AccessPermission[]> {
    return this.repository.listPermissions();
  }

  listUserRoles(userId: string): Promise<AccessUserRole[]> {
    return this.repository.listUserRoles(userId);
  }

  async createPermission(permission: CreateAccessPermission): Promise<AccessPermission> {
    if ((permission.effect === 'APPROVAL_REQUIRED') !== (permission.approverRole !== undefined)) {
      throw new InvalidApprovalPolicyError();
    }
    const id = await this.repository.createPermission(permission);
    if (!id) {
      throw new AccessTargetNotFoundError('Role or approver role not found');
    }
    return { id, ...permission };
  }

  async deletePermission(permissionId: string): Promise<void> {
    if (!(await this.repository.deletePermission(permissionId))) {
      throw new AccessTargetNotFoundError('Permission not found');
    }
  }

  async assignUserRole(
    userId: string,
    roleKey: string,
    grantedBy: string,
    expiresAt: Date | null,
  ): Promise<{ userId: string; role: string; expiresAt: Date | null }> {
    if (expiresAt && expiresAt.getTime() <= this.clock.now().getTime()) {
      throw new InvalidRoleExpiryError();
    }
    if (!(await this.repository.assignUserRole(userId, roleKey, grantedBy, expiresAt))) {
      throw new AccessTargetNotFoundError('User or role not found');
    }
    return { userId, role: roleKey, expiresAt };
  }

  async revokeUserRole(userId: string, roleKey: string): Promise<void> {
    if (!(await this.repository.revokeUserRole(userId, roleKey))) {
      throw new AccessTargetNotFoundError('User role grant not found');
    }
  }
}
