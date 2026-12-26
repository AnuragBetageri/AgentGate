import { resolve } from 'node:path';
import { createDatabaseClient, runDatabaseMigrations } from '@agentgate/server-db';
import { startTestPostgres } from '@agentgate/server-testing';
import { evaluatePolicy } from '@agentgate/server-policy-engine';
import { PostgresAccessRepository } from './postgres-access.repository';

describe('PostgresAccessRepository', () => {
  it('resolves inherited roles and seeded policies for an active user grant', async () => {
    const container = await startTestPostgres();
    const database = createDatabaseClient(container.getConnectionUri());
    const repository = new PostgresAccessRepository(database.pool);

    try {
      await runDatabaseMigrations(
        database,
        resolve(process.cwd(), 'libs/server/db/src/migrations'),
      );
      const user = await database.pool.query<{ id: string }>(
        `INSERT INTO users (email, password_hash, console_role)
         VALUES ('developer@example.test', 'test-hash', 'member')
         RETURNING id`,
      );
      const userId = user.rows[0]?.id;
      if (!userId) {
        throw new Error('Test user was not created');
      }
      expect(await repository.assignUserRole(userId, 'DEVELOPER', userId, null)).toBe(true);

      const snapshot = await repository.loadPolicySnapshot(userId);
      expect(snapshot.roleDepths).toEqual({ DEVELOPER: 0, INTERN: 1 });
      expect(
        evaluatePolicy({
          roles: Object.keys(snapshot.roleDepths),
          roleDepths: snapshot.roleDepths,
          permissions: snapshot.permissions,
          toolName: 'github__merge_pull_request',
          arguments: { base: 'main' },
        }),
      ).toMatchObject({
        effect: 'APPROVAL_REQUIRED',
        approverRole: 'LEAD_DEVELOPER',
      });

      await database.pool.query(
        `DELETE FROM role_permissions
         WHERE role_id = (SELECT id FROM roles WHERE key = 'DEVELOPER')
           AND tool_pattern = 'github__merge_pull_request'
           AND effect = 'APPROVAL_REQUIRED'`,
      );
      await vi.waitFor(
        async () => {
          const refreshed = await repository.loadPolicySnapshot(userId);
          expect(
            evaluatePolicy({
              roles: Object.keys(refreshed.roleDepths),
              roleDepths: refreshed.roleDepths,
              permissions: refreshed.permissions,
              toolName: 'github__merge_pull_request',
              arguments: { base: 'main' },
            }),
          ).toMatchObject({ effect: 'ALLOW' });
        },
        { timeout: 500, interval: 10 },
      );

      expect(
        await repository.assignUserRole(userId, 'DEVELOPER', userId, new Date(Date.now() - 1_000)),
      ).toBe(true);
      const expiredSnapshot = await repository.loadPolicySnapshot(userId);
      expect(expiredSnapshot.roleDepths).toEqual({});
      expect(expiredSnapshot.permissions).toEqual([]);
    } finally {
      await repository.onModuleDestroy();
      await database.pool.end();
      await container.stop();
    }
  }, 90_000);
});
