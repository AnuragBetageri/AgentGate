import { ChangeDetectorRef, Component, inject } from '@angular/core';
import { JsonPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ConsoleApi, errorMessage } from '../../core/console-api';

@Component({
  selector: 'app-roles',
  imports: [FormsModule, JsonPipe],
  templateUrl: './roles.html',
})
export class Roles {
  private readonly api = inject(ConsoleApi);
  private readonly changeDetector = inject(ChangeDetectorRef);
  roles: AccessRole[] = [];
  permissions: AccessPermission[] = [];
  users: UserRecord[] = [];
  userRoles: UserRoleGrant[] = [];
  selectedUserId = '';
  selectedRole = '';
  roleExpiresAt = '';
  policyRole = '';
  toolPattern = '';
  rulesJson = '[]';
  effect: 'ALLOW' | 'DENY' | 'APPROVAL_REQUIRED' = 'ALLOW';
  approverRole = '';
  reason = '';
  error = '';
  message = '';
  loading = true;

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.error = '';
    this.loading = true;
    try {
      [this.roles, this.permissions, this.users] = await Promise.all([
        this.api.get<AccessRole[]>('/access/roles'),
        this.api.get<AccessPermission[]>('/access/permissions'),
        this.api.get<UserRecord[]>('/users'),
      ]);
      this.policyRole ||= this.roles[0]?.key ?? '';
      this.selectedRole ||= this.roles[0]?.key ?? '';
      this.selectedUserId ||= this.users[0]?.id ?? '';
      if (this.selectedUserId) {
        this.userRoles = await this.api.get<UserRoleGrant[]>(
          `/access/users/${this.selectedUserId}/roles`,
        );
      }
    } catch (error) {
      this.error = errorMessage(error);
    } finally {
      this.loading = false;
      this.changeDetector.markForCheck();
    }
  }

  async assignRole(): Promise<void> {
    this.error = '';
    this.message = '';
    try {
      await this.api.put(
        `/access/users/${this.selectedUserId}/roles/${encodeURIComponent(this.selectedRole)}`,
        {
          ...(this.roleExpiresAt ? { expiresAt: new Date(this.roleExpiresAt).toISOString() } : {}),
        },
      );
      this.message = `Granted ${this.selectedRole} to the selected user.`;
      this.roleExpiresAt = '';
      this.userRoles = await this.api.get<UserRoleGrant[]>(
        `/access/users/${this.selectedUserId}/roles`,
      );
    } catch (error) {
      this.error = errorMessage(error);
    } finally {
      this.changeDetector.markForCheck();
    }
  }

  async revokeRole(role = this.selectedRole): Promise<void> {
    this.error = '';
    this.message = '';
    try {
      await this.api.delete(
        `/access/users/${this.selectedUserId}/roles/${encodeURIComponent(role)}`,
      );
      this.message = `Revoked ${role} from the selected user.`;
      await this.load();
    } catch (error) {
      this.error = errorMessage(error);
    } finally {
      this.changeDetector.markForCheck();
    }
  }

  async selectUser(userId: string): Promise<void> {
    this.selectedUserId = userId;
    this.error = '';
    try {
      this.userRoles = await this.api.get<UserRoleGrant[]>(`/access/users/${userId}/roles`);
    } catch (error) {
      this.error = errorMessage(error);
    } finally {
      this.changeDetector.markForCheck();
    }
  }

  async createPermission(): Promise<void> {
    this.error = '';
    this.message = '';
    try {
      await this.api.post('/access/permissions', {
        role: this.policyRole,
        toolPattern: this.toolPattern,
        effect: this.effect,
        rules: parseRules(this.rulesJson),
        ...(this.effect === 'APPROVAL_REQUIRED' ? { approverRole: this.approverRole } : {}),
        ...(this.reason ? { reason: this.reason } : {}),
      });
      this.message = 'Policy created.';
      this.toolPattern = '';
      this.rulesJson = '[]';
      this.reason = '';
      await this.load();
    } catch (error) {
      this.error = errorMessage(error);
      this.changeDetector.markForCheck();
    }
  }

  async deletePermission(permissionId: string): Promise<void> {
    this.error = '';
    try {
      await this.api.delete(`/access/permissions/${permissionId}`);
      this.message = 'Policy removed.';
      await this.load();
    } catch (error) {
      this.error = errorMessage(error);
      this.changeDetector.markForCheck();
    }
  }
}

interface AccessRole {
  readonly key: string;
  readonly name: string;
  readonly parentRole: string | null;
  readonly canApprove: boolean;
  readonly isAdmin: boolean;
}

interface AccessPermission {
  readonly id: string;
  readonly role: string;
  readonly toolPattern: string;
  readonly effect: string;
  readonly approverRole?: string;
  readonly reason?: string;
  readonly rules: readonly unknown[];
}

interface UserRecord {
  readonly id: string;
  readonly email: string;
}

interface UserRoleGrant {
  readonly role: string;
  readonly expiresAt: string | null;
}

function parseRules(value: string): unknown[] {
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed)) {
    throw new TypeError('Argument rules must be a JSON array.');
  }
  return parsed;
}
