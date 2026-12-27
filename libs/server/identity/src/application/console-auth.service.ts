import type { Clock, IdGenerator } from '@agentgate/shared-util';
import { InvalidCredentialsError, PasswordReuseError } from '../domain/identity-errors';
import type { ConsoleRole } from '../domain/console-role';
import { assertPasswordPolicy } from '../domain/password-policy';
import {
  ConsoleTokenService,
  PasswordHasher,
  SessionRepository,
  UserRepository,
  type UserProfile,
} from './ports/identity.repository';

const SESSION_LIFETIME_MS = 60 * 60 * 1000;

export interface LoginResult {
  readonly accessToken: string;
  readonly expiresAt: Date;
  readonly mustChangePassword: boolean;
  readonly user: UserProfile;
}

export class ConsoleAuthService {
  constructor(
    private readonly users: UserRepository,
    private readonly sessions: SessionRepository,
    private readonly passwordHasher: PasswordHasher,
    private readonly tokens: ConsoleTokenService,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
    private readonly dummyPasswordHash: string,
  ) {}

  async login(email: string, password: string): Promise<LoginResult> {
    const user = await this.users.findUserByEmail(email.trim().toLowerCase());
    const passwordMatches = await this.passwordHasher.verify(
      user?.passwordHash ?? this.dummyPasswordHash,
      password,
    );
    if (!user || !user.isActive || !passwordMatches) {
      throw new InvalidCredentialsError();
    }

    const issuedAt = this.clock.now();
    const expiresAt = new Date(issuedAt.getTime() + SESSION_LIFETIME_MS);
    const sessionId = this.ids.next();
    await this.sessions.createSession(sessionId, user.id, expiresAt);
    return {
      accessToken: await this.tokens.sign(user.id, sessionId, issuedAt, expiresAt),
      expiresAt,
      mustChangePassword: user.mustChangePassword,
      user: toProfile(user),
    };
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    keepSessionId?: string,
  ): Promise<void> {
    assertPasswordPolicy(newPassword);
    const user = await this.users.findUserById(userId);
    if (!user || !(await this.passwordHasher.verify(user.passwordHash, currentPassword))) {
      throw new InvalidCredentialsError();
    }
    if (newPassword === currentPassword) {
      throw new PasswordReuseError();
    }
    await this.users.changePassword(
      userId,
      await this.passwordHasher.hash(newPassword),
      keepSessionId,
    );
  }

  async logout(sessionId: string): Promise<void> {
    await this.sessions.revokeSession(sessionId);
  }
}

function toProfile(user: {
  readonly id: string;
  readonly email: string;
  readonly consoleRole: ConsoleRole;
  readonly isActive: boolean;
  readonly mustChangePassword: boolean;
  readonly createdAt: Date;
}): UserProfile {
  return {
    id: user.id,
    email: user.email,
    consoleRole: user.consoleRole,
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword,
    createdAt: user.createdAt,
  };
}
