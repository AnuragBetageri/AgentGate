import { Module } from '@nestjs/common';
import { DATABASE_CLIENT, DatabaseModule, type DatabaseClient } from '@agentgate/server-db';
import { IdentityModule } from '@agentgate/server-identity';
import { AccessPolicyService } from './application/access-policy.service';
import { AccessRepository } from './application/ports/access.repository';
import { PostgresAccessRepository } from './infrastructure/postgres-access.repository';
import { AccessController, CurrentAccessController } from './interface/access.controller';

@Module({
  imports: [DatabaseModule, IdentityModule],
  controllers: [AccessController, CurrentAccessController],
  providers: [
    {
      provide: AccessRepository,
      useFactory: (database: DatabaseClient) => new PostgresAccessRepository(database.pool),
      inject: [DATABASE_CLIENT],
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
