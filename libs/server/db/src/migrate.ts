import { resolve } from 'node:path';
import { createDatabaseClient, runDatabaseMigrations } from './lib/database';

async function main(): Promise<void> {
  const connectionString = process.env['AG_DATABASE_URL'];
  if (!connectionString) {
    throw new Error('AG_DATABASE_URL is required to run database migrations');
  }

  const database = createDatabaseClient(connectionString);
  try {
    await runDatabaseMigrations(database, resolve(process.cwd(), 'libs/server/db/src/migrations'));
    console.info('Database migrations applied');
  } finally {
    await database.pool.end();
  }
}

void main().catch((error: unknown) => {
  console.error('Database migration failed', error);
  process.exitCode = 1;
});
