import type { Clock, IdGenerator } from '@agentgate/shared-util';
import {
  AgentTokenNotFoundError,
  InvalidAgentTokenNameError,
  InvalidCredentialsError,
  InvalidTokenExpiryError,
  SelfDeactivationError,
  UserNotFoundError,
} from '../domain/identity-errors';
import type { ConsoleRole } from '../domain/console-role';
import { assertPasswordPolicy } from '../domain/password-policy';
import {
  AgentTokenSecretGenerator,
  IdentityRepository,
  PasswordHasher,
  type AgentTokenRecord,
  type UserProfile,
} from './ports/identity.repository';
import { hashAgentToken } from './agent-token-authenticator';
import { ConsoleJwtService } from '../infrastructure/console-jwt.service';

const SESSION_LIFETIME_MS = 60 * 60 * 1000;

export interface LoginResult {
  readonly accessToken: string;
  readonly expiresAt: Date;
  readonly mustChangePassword: boolean;
  readonly user: UserProfile;
}

export interface CreatedAgentToken {
  readonly token: string;
  readonly record: AgentTokenRecord;
}

export class IdentityApplicationService {
  constructor(
    private readonly repository: IdentityRepository,
    private readonly passwordHasher: PasswordHasher,
    private readonly jwt: ConsoleJwtService,
    private readonly tokenGenerator: AgentTokenSecretGenerator,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
    private readonly dummyPasswordHash: string,
  ) {}

  async login(email: string, password: string): Promise<LoginResult> {
    const user = await this.repository.findUserByEmail(normalizeEmail(email));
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
    await this.repository.createSession(sessionId, user.id, expiresAt);
    return {
      accessToken: await this.jwt.sign(user.id, sessionId, issuedAt, expiresAt),
      expiresAt,
      mustChangePassword: user.mustChangePassword,
      user: toProfile(user),
    };
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    assertPasswordPolicy(newPassword);
    const user = await this.repository.findUserById(userId);
    if (!user || !(await this.passwordHasher.verify(user.passwordHash, currentPassword))) {
      throw new InvalidCredentialsError();
    }
    await this.repository.changePassword(userId, await this.passwordHasher.hash(newPassword));
  }

  async logout(sessionId: string): Promise<void> {
    await this.repository.revokeSession(sessionId);
  }

  async createUser(
    email: string,
    temporaryPassword: string,
    consoleRole: ConsoleRole,
  ): Promise<UserProfile> {
    assertPasswordPolicy(temporaryPassword);
    return this.repository.createUser({
      email: normalizeEmail(email),
      passwordHash: await this.passwordHasher.hash(temporaryPassword),
      consoleRole,
    });
  }

  listUsers(): Promise<UserProfile[]> {
    return this.repository.listUsers();
  }

  async setUserActive(userId: string, isActive: boolean, currentUserId: string): Promise<void> {
    if (userId === currentUserId && !isActive) {
      throw new SelfDeactivationError();
    }
    if (!(await this.repository.setUserActive(userId, isActive))) {
      throw new UserNotFoundError();
    }
  }

  async createAgentToken(
    userId: string,
    name: string,
    expiresAt: Date,
  ): Promise<CreatedAgentToken> {
    const normalizedName = name.trim();
    if (normalizedName.length < 1 || normalizedName.length > 100) {
      throw new InvalidAgentTokenNameError();
    }
    if (expiresAt.getTime() <= this.clock.now().getTime()) {
      throw new InvalidTokenExpiryError();
    }
    const token = this.tokenGenerator.generate();
    const record = await this.repository.createAgentToken({
      userId,
      name: normalizedName,
      tokenHash: hashAgentToken(token),
      expiresAt,
    });
    return { token, record };
  }

  listAgentTokens(userId: string): Promise<AgentTokenRecord[]> {
    return this.repository.listAgentTokens(userId);
  }

  async revokeAgentToken(tokenId: string, userId: string): Promise<void> {
    if (!(await this.repository.revokeAgentToken(tokenId, userId))) {
      throw new AgentTokenNotFoundError();
    }
  }
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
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
