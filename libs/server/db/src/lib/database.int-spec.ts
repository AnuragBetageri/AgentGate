import { resolve } from 'node:path';
import { startTestPostgres } from '@agentgate/server-testing';
import { createDatabaseClient, runDatabaseMigrations } from './database';

describe('database migrations', () => {
  it('connects to PostgreSQL 17 and applies the migration journal', async () => {
    const container = await startTestPostgres();
    const database = createDatabaseClient(container.getConnectionUri());

    try {
      await runDatabaseMigrations(
        database,
        resolve(process.cwd(), 'libs/server/db/src/migrations'),
      );
      const result = await database.pool.query(
        'SELECT count(*)::int AS applied FROM "drizzle"."__drizzle_migrations"',
      );

      expect(result.rows[0]?.applied).toBe(7);

      const roles = await database.pool.query<{ key: string; parent: string | null }>(
        `SELECT child.key, parent.key AS parent
         FROM roles child
         LEFT JOIN roles parent ON parent.id = child.parent_role_id
         ORDER BY child.key`,
      );
      expect(roles.rows).toContainEqual({ key: 'DEVELOPER', parent: 'INTERN' });
      expect(roles.rows).toContainEqual({ key: 'LEAD_DEVELOPER', parent: 'DEVELOPER' });

      await expect(
        database.pool.query(
          `UPDATE roles SET parent_role_id = (SELECT id FROM roles WHERE key = 'LEAD_DEVELOPER')
           WHERE key = 'INTERN'`,
        ),
      ).rejects.toMatchObject({ constraint: 'roles_no_inheritance_cycle' });

      const seededPermissions = await database.pool.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM role_permissions',
      );
      expect(seededPermissions.rows[0]?.count).toBeGreaterThan(0);
    } finally {
      await database.pool.end();
      await container.stop();
    }
  }, 90_000);
});
