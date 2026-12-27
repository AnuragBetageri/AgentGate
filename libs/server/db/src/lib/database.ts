import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';

export interface DatabaseClient {
  readonly db: NodePgDatabase;
  readonly pool: Pool;
}

export function createDatabaseClient(connectionString: string): DatabaseClient {
  const pool = new Pool({ connectionString });
  return { db: drizzle(pool), pool };
}

export async function runDatabaseMigrations(
  database: DatabaseClient,
  migrationsFolder: string,
): Promise<void> {
  await migrate(database.db, { migrationsFolder });
}
