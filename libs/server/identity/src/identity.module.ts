import { randomBytes } from 'node:crypto';
import { Module } from '@nestjs/common';
import type { Clock, IdGenerator } from '@agentgate/shared-util';
import { DATABASE_CLIENT, DatabaseModule, type DatabaseClient } from '@agentgate/server-db';
import { loadEnvironment } from '@agentgate/server-platform';
import { AgentTokenAuthenticator } from './application/agent-token-authenticator';
import { AgentTokenService } from './application/agent-token.service';
import { ConsoleAuthService } from './application/console-auth.service';
import {
  AgentTokenRepository,
  AgentTokenSecretGenerator,
  ConsoleTokenService,
  PasswordHasher,
  SessionRepository,
  UserRepository,
} from './application/ports/identity.repository';
import { UserAdminService } from './application/user-admin.service';
import { ConsoleJwtService } from './infrastructure/console-jwt.service';
import { CryptoAgentTokenSecretGenerator } from './infrastructure/crypto-agent-token-secret-generator';
import { Argon2PasswordHasher } from './infrastructure/argon2-password-hasher';
import { PostgresIdentityRepository } from './infrastructure/postgres-identity.repository';
import { SystemIdentityPrimitives } from './infrastructure/system-identity-primitives';
import {
  IdentityAgentTokensController,
  IdentityAuthController,
  IdentityUsersController,
} from './interface/http/identity.controllers';
import { ConsoleAuthGuard } from './interface/http/console-auth.guard';
import { ConsoleRoleGuard } from './interface/http/console-role.guard';
import { PasswordChangedGuard } from './interface/http/password-changed.guard';

const IDENTITY_CLOCK = Symbol('IDENTITY_CLOCK');
const IDENTITY_IDS = Symbol('IDENTITY_IDS');

@Module({
  imports: [DatabaseModule],
  controllers: [IdentityAuthController, IdentityUsersController, IdentityAgentTokensController],
  providers: [
    {
      provide: PostgresIdentityRepository,
      useFactory: (database: DatabaseClient) => new PostgresIdentityRepository(database.pool),
      inject: [DATABASE_CLIENT],
    },
    { provide: UserRepository, useExisting: PostgresIdentityRepository },
    { provide: SessionRepository, useExisting: PostgresIdentityRepository },
    { provide: AgentTokenRepository, useExisting: PostgresIdentityRepository },
    { provide: PasswordHasher, useClass: Argon2PasswordHasher },
    { provide: AgentTokenSecretGenerator, useClass: CryptoAgentTokenSecretGenerator },
    {
      provide: SystemIdentityPrimitives,
      useClass: SystemIdentityPrimitives,
    },
    {
      provide: IDENTITY_CLOCK,
      useExisting: SystemIdentityPrimitives,
    },
    {
      provide: IDENTITY_IDS,
      useExisting: SystemIdentityPrimitives,
    },
    {
      provide: ConsoleTokenService,
      useFactory: (): ConsoleTokenService => {
        const secret = loadEnvironment().jwtSecret;
        if (!secret) {
          throw new Error('AG_JWT_SECRET is required');
        }
        return new ConsoleJwtService(secret);
      },
    },
    {
      provide: ConsoleAuthService,
      useFactory: async (
        users: UserRepository,
        sessions: SessionRepository,
        hasher: PasswordHasher,
        tokens: ConsoleTokenService,
        clock: Clock,
        ids: IdGenerator,
      ) =>
        new ConsoleAuthService(
          users,
          sessions,
          hasher,
          tokens,
          clock,
          ids,
          await hasher.hash(randomBytes(32).toString('base64url')),
        ),
      inject: [
        UserRepository,
        SessionRepository,
        PasswordHasher,
        ConsoleTokenService,
        IDENTITY_CLOCK,
        IDENTITY_IDS,
      ],
    },
    {
      provide: UserAdminService,
      useFactory: (users: UserRepository, hasher: PasswordHasher) =>
        new UserAdminService(users, hasher),
      inject: [UserRepository, PasswordHasher],
    },
    {
      provide: AgentTokenService,
      useFactory: (
        tokens: AgentTokenRepository,
        tokenGenerator: AgentTokenSecretGenerator,
        clock: Clock,
      ) => new AgentTokenService(tokens, tokenGenerator, clock),
      inject: [AgentTokenRepository, AgentTokenSecretGenerator, IDENTITY_CLOCK],
    },
    {
      provide: AgentTokenAuthenticator,
      useFactory: (repository: AgentTokenRepository, clock: Clock) =>
        new AgentTokenAuthenticator(repository, clock),
      inject: [AgentTokenRepository, IDENTITY_CLOCK],
    },
    ConsoleAuthGuard,
    ConsoleRoleGuard,
    PasswordChangedGuard,
  ],
  exports: [
    AgentTokenAuthenticator,
    ConsoleAuthService,
    UserAdminService,
    AgentTokenService,
    ConsoleTokenService,
    SessionRepository,
    SystemIdentityPrimitives,
    ConsoleAuthGuard,
    ConsoleRoleGuard,
    PasswordChangedGuard,
  ],
})
export class IdentityModule {}
