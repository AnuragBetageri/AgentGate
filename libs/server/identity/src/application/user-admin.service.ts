import { SelfDeactivationError, UserNotFoundError } from '../domain/identity-errors';
import type { ConsoleRole } from '../domain/console-role';
import { assertPasswordPolicy } from '../domain/password-policy';
import { PasswordHasher, UserRepository, type UserProfile } from './ports/identity.repository';

export class UserAdminService {
  constructor(
    private readonly users: UserRepository,
    private readonly passwordHasher: PasswordHasher,
  ) {}

  async createUser(
    email: string,
    temporaryPassword: string,
    consoleRole: ConsoleRole,
  ): Promise<UserProfile> {
    assertPasswordPolicy(temporaryPassword);
    return this.users.createUser({
      email: email.trim().toLowerCase(),
      passwordHash: await this.passwordHasher.hash(temporaryPassword),
      consoleRole,
    });
  }

  listUsers(): Promise<UserProfile[]> {
    return this.users.listUsers();
  }

  async setUserActive(userId: string, isActive: boolean, currentUserId: string): Promise<void> {
    if (userId === currentUserId && !isActive) {
      throw new SelfDeactivationError();
    }
    if (!(await this.users.setUserActive(userId, isActive))) {
      throw new UserNotFoundError();
    }
  }
}
