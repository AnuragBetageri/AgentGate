import { Module } from '@nestjs/common';
import { DATABASE_CLIENT, DatabaseModule, type DatabaseClient } from '@agentgate/server-db';
import { AuditWriter } from './application/ports/audit-writer';
import { PostgresAuditWriter } from './infrastructure/postgres-audit-writer';

@Module({
  imports: [DatabaseModule],
  providers: [
    {
      provide: AuditWriter,
      useFactory: (database: DatabaseClient): AuditWriter => new PostgresAuditWriter(database.pool),
      inject: [DATABASE_CLIENT],
    },
  ],
  exports: [AuditWriter],
})
export class AuditModule {}
