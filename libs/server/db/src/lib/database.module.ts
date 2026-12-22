import { Global, Inject, Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import { createDatabaseClient, type DatabaseClient } from './database';

export const DATABASE_CLIENT = Symbol('DATABASE_CLIENT');

@Injectable()
class DatabasePoolLifecycle implements OnModuleDestroy {
  constructor(@Inject(DATABASE_CLIENT) private readonly database: DatabaseClient) {}

  onModuleDestroy(): Promise<void> {
    return this.database.pool.end();
  }
}

@Global()
@Module({
  providers: [
    {
      provide: DATABASE_CLIENT,
      useFactory: (): DatabaseClient => {
        const connectionString = process.env['AG_DATABASE_URL'];
        if (!connectionString) {
          throw new Error('AG_DATABASE_URL is required');
        }
        return createDatabaseClient(connectionString);
      },
    },
    DatabasePoolLifecycle,
  ],
  exports: [DATABASE_CLIENT],
})
export class DatabaseModule {}
