import { Module } from '@nestjs/common';
import type { Clock } from '@agentgate/shared-util';
import { DATABASE_CLIENT, DatabaseModule, type DatabaseClient } from '@agentgate/server-db';
import { IdentityModule, SystemIdentityPrimitives } from '@agentgate/server-identity';
import { AccessAdminService } from './application/access-admin.service';
import { AccessPolicyService } from './application/access-policy.service';
import { AccessRepository } from './application/ports/access.repository';
import { PostgresAccessRepository } from './infrastructure/postgres-access.repository';
import { AccessController, CurrentAccessController } from './interface/access.controller';
import {
  AccessTeamsController,
  TemporaryAccessController,
} from './interface/temporary-access.controller';

const ACCESS_CLOCK = Symbol('ACCESS_CLOCK');

@Module({
  imports: [DatabaseModule, IdentityModule],
  controllers: [
    AccessController,
    CurrentAccessController,
    AccessTeamsController,
    TemporaryAccessController,
  ],
  providers: [
    {
      provide: ACCESS_CLOCK,
      useFactory: (): Clock => new SystemIdentityPrimitives(),
    },
    {
      provide: AccessRepository,
      useFactory: (database: DatabaseClient) => new PostgresAccessRepository(database.pool),
      inject: [DATABASE_CLIENT],
    },
    {
      provide: AccessAdminService,
      useFactory: (repository: AccessRepository, clock: Clock) =>
        new AccessAdminService(repository, clock),
      inject: [AccessRepository, ACCESS_CLOCK],
    },
    {
      provide: AccessPolicyService,
      useFactory: (repository: AccessRepository) => new AccessPolicyService(repository),
      inject: [AccessRepository],
    },
  ],
  exports: [AccessPolicyService],
})
export class AccessModule {}
