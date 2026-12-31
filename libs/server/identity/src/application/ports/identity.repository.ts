import type { ConsoleRole } from '../../domain/console-role';

export interface UserAccount {
  readonly id: string;
  readonly email: string;
  readonly passwordHash: string;
  readonly consoleRole: ConsoleRole;
  readonly isActive: boolean;
  readonly mustChangePassword: boolean;
  readonly createdAt: Date;
}

export type UserProfile = Omit<UserAccount, 'passwordHash'>;

export interface SessionPrincipal extends UserProfile {
  readonly sessionId: string;
  readonly sessionExpiresAt: Date;
  readonly sessionRevokedAt: Date | null;
}

export interface AgentTokenRecord {
  readonly id: string;
  readonly userId: string;
  readonly name: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
}

export interface AgentTokenStatus {
  readonly tokenId: string;
  readonly userId: string;
  readonly userIsActive: boolean;
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
}

export interface AgentTokenLookupRepository {
  findAgentTokenByHash(tokenHash: string): Promise<AgentTokenStatus | undefined>;
  findAgentTokensByIds(tokenIds: readonly string[]): Promise<AgentTokenStatus[]>;
}

export interface CreateUserRecord {
  readonly email: string;
  readonly passwordHash: string;
  readonly consoleRole: ConsoleRole;
}

export interface CreateAgentTokenRecord {
  readonly userId: string;
  readonly name: string;
  readonly tokenHash: string;
  readonly expiresAt: Date;
}

export interface ConsoleJwtClaims {
  readonly userId: string;
  readonly sessionId: string;
  readonly expiresAt: Date;
}

export abstract class ConsoleTokenService {
  abstract sign(
    userId: string,
    sessionId: string,
    issuedAt: Date,
    expiresAt: Date,
  ): Promise<string>;
  abstract verify(token: string, now: Date): Promise<ConsoleJwtClaims | undefined>;
}

export abstract class UserRepository {
  abstract findUserByEmail(email: string): Promise<UserAccount | undefined>;
  abstract findUserById(userId: string): Promise<UserAccount | undefined>;
  abstract createUser(input: CreateUserRecord): Promise<UserProfile>;
  abstract bootstrapAdmin(input: CreateUserRecord): Promise<UserProfile>;
  abstract listUsers(): Promise<UserProfile[]>;
  abstract setUserActive(userId: string, isActive: boolean): Promise<boolean>;
  abstract changePassword(
    userId: string,
    passwordHash: string,
    keepSessionId?: string,
  ): Promise<void>;
}

export abstract class SessionRepository {
  abstract createSession(sessionId: string, userId: string, expiresAt: Date): Promise<void>;
  abstract findSessionPrincipal(sessionId: string): Promise<SessionPrincipal | undefined>;
  abstract revokeSession(sessionId: string): Promise<void>;
}

export abstract class AgentTokenRepository implements AgentTokenLookupRepository {
  abstract createAgentToken(input: CreateAgentTokenRecord): Promise<AgentTokenRecord>;
  abstract listAgentTokens(userId: string): Promise<AgentTokenRecord[]>;
  abstract revokeAgentToken(tokenId: string, userId: string): Promise<boolean>;
  abstract findAgentTokenByHash(tokenHash: string): Promise<AgentTokenStatus | undefined>;
  abstract findAgentTokensByIds(tokenIds: readonly string[]): Promise<AgentTokenStatus[]>;
}

export abstract class PasswordHasher {
  abstract hash(password: string): Promise<string>;
  abstract verify(passwordHash: string, password: string): Promise<boolean>;
}

export abstract class AgentTokenSecretGenerator {
  abstract generate(): string;
}
