import { randomBytes } from 'node:crypto';
import { Module } from '@nestjs/common';
import type { Clock, IdGenerator } from '@agentgate/shared-util';
import { DATABASE_CLIENT, DatabaseModule, type DatabaseClient } from '@agentgate/server-db';
import { loadEnvironment } from '@agentgate/server-platform';
import { AgentTokenAuthenticator } from './application/agent-token-authenticator';
import { IdentityApplicationService } from './application/identity-application.service';
import {
  AgentTokenSecretGenerator,
  IdentityRepository,
  PasswordHasher,
} from './application/ports/identity.repository';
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
      provide: IdentityRepository,
      useFactory: (database: DatabaseClient) => new PostgresIdentityRepository(database.pool),
      inject: [DATABASE_CLIENT],
    },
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
      provide: ConsoleJwtService,
      useFactory: (): ConsoleJwtService => {
        const secret = loadEnvironment().jwtSecret;
        if (!secret) {
          throw new Error('AG_JWT_SECRET is required');
        }
        return new ConsoleJwtService(secret);
      },
    },
    {
      provide: IdentityApplicationService,
      useFactory: async (
        repository: IdentityRepository,
        hasher: PasswordHasher,
        jwt: ConsoleJwtService,
        tokenGenerator: AgentTokenSecretGenerator,
        clock: Clock,
        ids: IdGenerator,
      ) =>
        new IdentityApplicationService(
          repository,
          hasher,
          jwt,
          tokenGenerator,
          clock,
          ids,
          await hasher.hash(randomBytes(32).toString('base64url')),
        ),
      inject: [
        IdentityRepository,
        PasswordHasher,
        ConsoleJwtService,
        AgentTokenSecretGenerator,
        IDENTITY_CLOCK,
        IDENTITY_IDS,
      ],
    },
    {
      provide: AgentTokenAuthenticator,
      useFactory: (repository: IdentityRepository, clock: Clock) =>
        new AgentTokenAuthenticator(repository, clock),
      inject: [IdentityRepository, IDENTITY_CLOCK],
    },
    ConsoleAuthGuard,
    ConsoleRoleGuard,
    PasswordChangedGuard,
  ],
  exports: [
    AgentTokenAuthenticator,
    IdentityApplicationService,
    IdentityRepository,
    ConsoleJwtService,
    SystemIdentityPrimitives,
    ConsoleAuthGuard,
    ConsoleRoleGuard,
    PasswordChangedGuard,
  ],
})
export class IdentityModule {}
