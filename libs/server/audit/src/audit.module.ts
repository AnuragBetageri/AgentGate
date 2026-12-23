import { Module } from '@nestjs/common';
import { DATABASE_CLIENT, DatabaseModule, type DatabaseClient } from '@agentgate/server-db';
import { IdentityModule } from '@agentgate/server-identity';
import { AuditQueryService } from './application/audit-query.service';
import { AuditQueryRepository } from './application/ports/audit-query.repository';
import { AuditWriter } from './application/ports/audit-writer';
import { PostgresAuditQueryRepository } from './infrastructure/postgres-audit-query.repository';
import { PostgresAuditWriter } from './infrastructure/postgres-audit-writer';
import { AuditController } from './interface/audit.controller';

@Module({
  imports: [DatabaseModule, IdentityModule],
  controllers: [AuditController],
  providers: [
    {
      provide: AuditWriter,
      useFactory: (database: DatabaseClient): AuditWriter => new PostgresAuditWriter(database.pool),
      inject: [DATABASE_CLIENT],
    },
    {
      provide: AuditQueryRepository,
      useFactory: (database: DatabaseClient) => new PostgresAuditQueryRepository(database.pool),
      inject: [DATABASE_CLIENT],
    },
    {
      provide: AuditQueryService,
      useFactory: (repository: AuditQueryRepository) => new AuditQueryService(repository),
      inject: [AuditQueryRepository],
    },
  ],
  exports: [AuditWriter, AuditQueryService],
})
export class AuditModule {}
