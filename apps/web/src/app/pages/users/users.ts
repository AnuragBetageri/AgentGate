import { ChangeDetectorRef, Component, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ConsoleApi, errorMessage } from '../../core/console-api';
import { ConsoleAuth } from '../../core/console-auth';
import { FilterListPipe, listFilterThreshold } from '../../core/filter-list.pipe';

@Component({
  selector: 'app-users',
  imports: [DatePipe, FilterListPipe, FormsModule],
  templateUrl: './users.html',
})
export class Users {
  private readonly api = inject(ConsoleApi);
  private readonly changeDetector = inject(ChangeDetectorRef);
  readonly currentUserId = inject(ConsoleAuth).user()?.id;
  users: UserRecord[] = [];
  userFilter = '';
  protected readonly filterThreshold = listFilterThreshold;
  protected readonly userText = (user: UserRecord) =>
    `${user.email} ${user.consoleRole} ${user.isActive ? 'active' : 'inactive'}`;
  email = '';
  temporaryPassword = '';
  consoleRole: 'admin' | 'approver' | 'member' = 'member';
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
      this.users = await this.api.get<UserRecord[]>('/users');
    } catch (error) {
      this.error = errorMessage(error);
    } finally {
      this.loading = false;
      this.changeDetector.markForCheck();
    }
  }

  async createUser(): Promise<void> {
    this.error = '';
    this.message = '';
    try {
      await this.api.post('/users', {
        email: this.email,
        temporaryPassword: this.temporaryPassword,
        consoleRole: this.consoleRole,
      });
      this.message = 'User created. Share the temporary password securely; it is not shown again.';
      this.email = '';
      this.temporaryPassword = '';
      await this.load();
    } catch (error) {
      this.error = errorMessage(error);
      this.changeDetector.markForCheck();
    }
  }

  async toggleStatus(user: UserRecord): Promise<void> {
    this.error = '';
    try {
      await this.api.patch(`/users/${user.id}/status`, { isActive: !user.isActive });
      this.message = `${user.email} ${user.isActive ? 'deactivated' : 'activated'}.`;
      await this.load();
    } catch (error) {
      this.error = errorMessage(error);
      this.changeDetector.markForCheck();
    }
  }
}

interface UserRecord {
  readonly id: string;
  readonly email: string;
  readonly consoleRole: string;
  readonly isActive: boolean;
  readonly mustChangePassword: boolean;
  readonly createdAt: string;
}
