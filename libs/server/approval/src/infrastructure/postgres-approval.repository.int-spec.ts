import { resolve } from 'node:path';
import { createDatabaseClient, runDatabaseMigrations } from '@agentgate/server-db';
import { startTestPostgres } from '@agentgate/server-testing';
import { ApprovalRoleRequiredError, ApprovalTransitionError } from '../domain/approval-request';
import { PostgresApprovalRepository } from './postgres-approval.repository';

describe('PostgresApprovalRepository', () => {
  it('creates, decides, consumes once, and rejects racing decisions', async () => {
    const container = await startTestPostgres();
    const database = createDatabaseClient(container.getConnectionUri());
    const repository = new PostgresApprovalRepository(database.pool);

    try {
      await runDatabaseMigrations(
        database,
        resolve(process.cwd(), 'libs/server/db/src/migrations'),
      );
      const users = await database.pool.query<{ id: string }>(
        `INSERT INTO users (email, password_hash, console_role, must_change_password)
         VALUES ('requester@approval.test', 'hash', 'member', false),
                ('approver-a@approval.test', 'hash', 'approver', false),
                ('approver-b@approval.test', 'hash', 'approver', false),
                ('not-approver@approval.test', 'hash', 'member', false)
         RETURNING id`,
      );
      const [requester, approverA, approverB, notApprover] = users.rows;
      if (!requester || !approverA || !approverB || !notApprover) {
        throw new Error('Approval test users were not created');
      }
      await database.pool.query(
        `INSERT INTO user_roles (user_id, role_id, granted_by)
         SELECT user_record.id, role.id, $1
         FROM users user_record CROSS JOIN roles role
         WHERE user_record.id = ANY($2::uuid[]) AND role.key IN ('DBA', 'LEAD_DEVELOPER')`,
        [requester.id, [approverA.id, approverB.id]],
      );
      await database.pool.query(
        `INSERT INTO user_roles (user_id, role_id, granted_by)
         SELECT $1, id, $2 FROM roles WHERE key = 'INTERN'`,
        [requester.id, requester.id],
      );

      const approvalInput = {
        requesterId: requester.id,
        toolName: 'pgprod__query',
        argsHash: 'a'.repeat(64),
        approverRole: 'DBA',
      };
      const pending = await repository.resolveToolApproval(approvalInput);
      expect(pending.status).toBe('PENDING');
      const duplicatePending = await repository.resolveToolApproval(approvalInput);
      expect(duplicatePending.request.requestNumber).toBe(pending.request.requestNumber);

      const approved = await repository.decide({
        requestNumber: pending.request.requestNumber,
        actorId: approverA.id,
        decision: 'APPROVE',
        comment: 'Reviewed the request',
      });
      expect(approved).toMatchObject({
        status: 'APPROVED',
        decidedBy: approverA.id,
        decisionComment: 'Reviewed the request',
      });

      const consumed = await repository.resolveToolApproval(approvalInput);
      expect(consumed.status).toBe('CONSUMED');
      expect(consumed.request.status).toBe('USED');
      const replay = await repository.resolveToolApproval(approvalInput);
      expect(replay.status).toBe('USED');

      const raceInput = {
        ...approvalInput,
        toolName: 'pgprod__drop_table',
        argsHash: 'b'.repeat(64),
      };
      const raceRequest = await repository.resolveToolApproval(raceInput);
      await expect(
        repository.decide({
          requestNumber: raceRequest.request.requestNumber,
          actorId: notApprover.id,
          decision: 'APPROVE',
          comment: 'Unauthorized decision attempt',
        }),
      ).rejects.toBeInstanceOf(ApprovalRoleRequiredError);
      const decisions = await Promise.allSettled([
        repository.decide({
          requestNumber: raceRequest.request.requestNumber,
          actorId: approverA.id,
          decision: 'APPROVE',
          comment: 'Approve competing decision',
        }),
        repository.decide({
          requestNumber: raceRequest.request.requestNumber,
          actorId: approverB.id,
          decision: 'DENY',
          comment: 'Deny competing decision',
        }),
      ]);
      expect(decisions.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      const rejected = decisions.find((result) => result.status === 'rejected');
      expect(rejected?.status).toBe('rejected');
      if (rejected?.status === 'rejected') {
        expect(rejected.reason).toBeInstanceOf(ApprovalTransitionError);
        expect(rejected.reason).toMatchObject({ code: 'not_pending' });
      }

      const deniedInput = {
        ...approvalInput,
        toolName: 'pgprod__denied',
        argsHash: 'e'.repeat(64),
      };
      const deniedRequest = await repository.resolveToolApproval(deniedInput);
      await repository.decide({
        requestNumber: deniedRequest.request.requestNumber,
        actorId: approverB.id,
        decision: 'DENY',
        comment: 'Declined the operation',
      });
      expect((await repository.resolveToolApproval(deniedInput)).status).toBe('DENIED');

      const selfRequest = await repository.resolveToolApproval({
        ...approvalInput,
        toolName: 'pgprod__self_check',
        argsHash: 'c'.repeat(64),
      });
      await expect(
        repository.decide({
          requestNumber: selfRequest.request.requestNumber,
          actorId: requester.id,
          decision: 'APPROVE',
          comment: 'Attempted self-approval',
        }),
      ).rejects.toMatchObject({ code: 'self_approval' });
      await expect(
        database.pool.query(
          `UPDATE approval_requests
           SET status = 'APPROVED', decided_by = requester_id,
               decision_comment = 'Attempted self-approval'
           WHERE request_number = $1`,
          [selfRequest.request.requestNumber],
        ),
      ).rejects.toMatchObject({ constraint: 'approval_requests_no_self_approval' });

      const expiredRequest = await repository.resolveToolApproval({
        ...approvalInput,
        toolName: 'pgprod__expired',
        argsHash: 'd'.repeat(64),
      });
      await database.pool.query(
        `UPDATE approval_requests SET expires_at = now() - interval '1 second'
         WHERE request_number = $1`,
        [expiredRequest.request.requestNumber],
      );
      await expect(
        repository.decide({
          requestNumber: expiredRequest.request.requestNumber,
          actorId: approverA.id,
          decision: 'APPROVE',
          comment: 'Attempted after expiry',
        }),
      ).rejects.toMatchObject({ code: 'expired' });
      const expiredState = await database.pool.query<{ status: string }>(
        'SELECT status FROM approval_requests WHERE request_number = $1',
        [expiredRequest.request.requestNumber],
      );
      expect(expiredState.rows[0]?.status).toBe('EXPIRED');
    } finally {
      await database.pool.end();
      await container.stop();
    }
  }, 90_000);
});
