import { resolve } from 'node:path';
import { createDatabaseClient, runDatabaseMigrations } from '@agentgate/server-db';
import { startTestPostgres } from '@agentgate/server-testing';
import { AuditQueryService } from '../application/audit-query.service';
import { PostgresAuditQueryRepository } from './postgres-audit-query.repository';

describe('PostgresAuditQueryRepository', () => {
  it('filters and keyset-paginates immutable audit events, and calculates dashboard stats', async () => {
    const container = await startTestPostgres();
    const database = createDatabaseClient(container.getConnectionUri());

    try {
      await runDatabaseMigrations(
        database,
        resolve(process.cwd(), 'libs/server/db/src/migrations'),
      );
      const users = await database.pool.query<{ id: string }>(
        `INSERT INTO users (email, password_hash, console_role, is_active, must_change_password)
         VALUES ('active@audit.test', 'hash', 'member', true, false),
                ('inactive@audit.test', 'hash', 'member', false, false)
         RETURNING id`,
      );
      const activeUser = users.rows[0];
      const inactiveUser = users.rows[1];
      if (!activeUser || !inactiveUser) {
        throw new Error('Audit test users were not created');
      }

      const events = await database.pool.query<{ id: string }>(
        `INSERT INTO audit_events
           (agent_id, server_prefix, tool_name, decision, outcome, reason, latency_ms, created_at)
         VALUES
           ($1, 'pgdemo', 'pgdemo__query', 'allow', 'success', 'Allowed', 4, now() - interval '3 minutes'),
           ($1, 'pgdemo', 'pgdemo__query', 'deny', 'failure', 'Denied', 8, now() - interval '2 minutes'),
           ($2, 'tickets', 'tickets__create', 'approval_required', 'pending', 'Needs review', 3, now() - interval '1 minute')
         RETURNING id`,
        [activeUser.id, inactiveUser.id],
      );
      expect(events.rows).toHaveLength(3);

      await database.pool.query(
        `INSERT INTO approval_requests (requester_id, tool_name, args_hash, approver_role_id)
         SELECT $1, 'pgprod__query', $2, role.id
         FROM roles role WHERE role.key = 'LEAD_DEVELOPER'`,
        [activeUser.id, 'a'.repeat(64)],
      );

      const queryService = new AuditQueryService(new PostgresAuditQueryRepository(database.pool));
      const firstPage = await queryService.search({
        userId: activeUser.id,
        toolName: 'pgdemo__query',
        from: new Date(Date.now() - 10 * 60_000),
        to: new Date(Date.now() + 60_000),
        limit: 1,
      });
      expect(firstPage.items).toHaveLength(1);
      expect(firstPage.items[0]?.userId).toBe(activeUser.id);
      expect(firstPage.nextCursor).toBeTruthy();

      if (!firstPage.nextCursor) {
        throw new Error('Expected the first page to include a cursor');
      }
      const secondPage = await queryService.search({
        userId: activeUser.id,
        toolName: 'pgdemo__query',
        from: new Date(Date.now() - 10 * 60_000),
        to: new Date(Date.now() + 60_000),
        limit: 1,
        cursor: firstPage.nextCursor,
      });
      expect(secondPage.items).toHaveLength(1);
      expect(secondPage.items[0]?.id).not.toBe(firstPage.items[0]?.id);
      expect(secondPage.nextCursor).toBeNull();

      const denied = await queryService.search({
        userId: activeUser.id,
        decision: 'deny',
        limit: 10,
      });
      expect(denied.items).toHaveLength(1);
      expect(denied.items[0]).toMatchObject({
        decision: 'deny',
        reason: 'Denied',
        latencyMs: 8,
      });

      await expect(
        database.pool.query(`UPDATE audit_events SET reason = 'tampered' WHERE id = $1`, [
          events.rows[0]?.id,
        ]),
      ).rejects.toMatchObject({ constraint: 'audit_events_append_only' });
      await expect(
        database.pool.query('DELETE FROM audit_events WHERE id = $1', [events.rows[0]?.id]),
      ).rejects.toMatchObject({ constraint: 'audit_events_append_only' });

      const dashboard = await new PostgresAuditQueryRepository(database.pool).dashboard();
      expect(dashboard).toMatchObject({
        callsToday: 3,
        denialsToday: 1,
        pendingApprovals: 1,
        activeUsers: 1,
      });
      expect(dashboard.topTools).toContainEqual({ toolName: 'pgdemo__query', calls: 2 });
      expect(dashboard.recentActivity).toHaveLength(3);
    } finally {
      await database.pool.end();
      await container.stop();
    }
  }, 90_000);
});
