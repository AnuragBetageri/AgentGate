import { Module } from '@nestjs/common';
import { DATABASE_CLIENT, DatabaseModule, type DatabaseClient } from '@agentgate/server-db';
import { IdentityModule } from '@agentgate/server-identity';
import { ApprovalRepository } from './application/ports/approval.repository';
import { ApprovalService } from './application/approval.service';
import { PostgresApprovalRepository } from './infrastructure/postgres-approval.repository';
import { ApprovalController } from './interface/approval.controller';

@Module({
  imports: [DatabaseModule, IdentityModule],
  controllers: [ApprovalController],
  providers: [
    {
      provide: ApprovalRepository,
      useFactory: (database: DatabaseClient) => new PostgresApprovalRepository(database.pool),
      inject: [DATABASE_CLIENT],
    },
    {
      provide: ApprovalService,
      useFactory: (repository: ApprovalRepository) => new ApprovalService(repository),
      inject: [ApprovalRepository],
    },
  ],
  exports: [ApprovalService],
})
export class ApprovalModule {}
