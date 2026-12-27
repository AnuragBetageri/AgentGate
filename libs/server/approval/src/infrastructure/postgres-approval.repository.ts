import type { Pool, PoolClient, QueryResultRow } from 'pg';
import {
  ApprovalRequestNotFoundError,
  ApprovalRoleRequiredError,
  ApprovalTransitionError,
  consumeApprovalRequest,
  decideApprovalRequest,
  type ApprovalRequest,
  type ApprovalStatus,
} from '../domain/approval-request';
import {
  ApprovalRepository,
  type ApprovalResolution,
  type DecideApprovalInput,
  type PendingApproval,
  type ResolveToolApproval,
} from '../application/ports/approval.repository';

interface ApprovalRow extends QueryResultRow {
  request_number: string;
  requester_id: string;
  tool_name: string;
  args_hash: string;
  approver_role: string;
  status: ApprovalStatus;
  created_at: Date;
  expires_at: Date;
  decided_by: string | null;
  decision_comment: string | null;
  used_at: Date | null;
}

interface PendingApprovalRow extends QueryResultRow {
  request_number: string;
  requester_email: string;
  tool_name: string;
  args_hash: string;
  approver_role: string;
  created_at: Date;
  expires_at: Date;
}

const ACTIVE_STATUSES = `('PENDING', 'APPROVED', 'DENIED', 'USED')`;

export class PostgresApprovalRepository extends ApprovalRepository {
  constructor(private readonly pool: Pool) {
    super();
  }

  async resolveToolApproval(input: ResolveToolApproval): Promise<ApprovalResolution> {
    const client = await this.pool.connect();
    let transactionOpen = false;
    try {
      await client.query('BEGIN');
      transactionOpen = true;
      await client.query(
        `UPDATE approval_requests
         SET status = 'EXPIRED'
         WHERE requester_id = $1 AND tool_name = $2 AND args_hash = $3
           AND approver_role_id = (SELECT id FROM roles WHERE key = $4)
           AND status = 'PENDING' AND expires_at <= clock_timestamp()`,
        [input.requesterId, input.toolName, input.argsHash, input.approverRole],
      );

      let existing = await this.findActiveRequest(client, input);
      if (existing?.status === 'PENDING' && existing.expires_at.getTime() <= Date.now()) {
        await client.query(
          `UPDATE approval_requests
           SET status = 'EXPIRED'
           WHERE request_number = $1 AND status = 'PENDING'
             AND expires_at <= clock_timestamp()`,
          [existing.request_number],
        );
        existing = undefined;
      }
      if (existing) {
        const resolution = await this.resolveExisting(client, existing);
        await client.query('COMMIT');
        transactionOpen = false;
        return resolution;
      }

      const inserted = await client.query<ApprovalRow>(
        `INSERT INTO approval_requests
           (requester_id, tool_name, args_hash, approver_role_id)
         SELECT $1, $2, $3, role.id
         FROM roles role
         WHERE role.key = $4 AND role.can_approve
         ON CONFLICT (requester_id, tool_name, args_hash, approver_role_id)
           WHERE status IN ${ACTIVE_STATUSES}
           DO NOTHING
         RETURNING request_number, requester_id, tool_name, args_hash,
                   (SELECT key FROM roles WHERE id = approver_role_id) AS approver_role,
                   status, created_at, expires_at, decided_by, decision_comment, used_at`,
        [input.requesterId, input.toolName, input.argsHash, input.approverRole],
      );
      const created = inserted.rows[0];
      if (created) {
        await client.query('COMMIT');
        transactionOpen = false;
        return { status: 'PENDING', request: mapApproval(created) };
      }

      const concurrent = await this.findActiveRequest(client, input);
      if (!concurrent) {
        throw new ApprovalRoleRequiredError();
      }
      const resolution = await this.resolveExisting(client, concurrent);
      await client.query('COMMIT');
      transactionOpen = false;
      return resolution;
    } catch (error) {
      if (transactionOpen) {
        await client.query('ROLLBACK');
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async listPendingForApprover(approverId: string): Promise<PendingApproval[]> {
    await this.pool.query(
      `UPDATE approval_requests
       SET status = 'EXPIRED'
       WHERE status = 'PENDING' AND expires_at <= clock_timestamp()`,
    );
    const result = await this.pool.query<PendingApprovalRow>(
      `WITH RECURSIVE effective_roles (role_id, path) AS (
         SELECT role.id, ARRAY[role.id]
         FROM user_roles grant_record
         JOIN roles role ON role.id = grant_record.role_id
         WHERE grant_record.user_id = $1
           AND (
             grant_record.expires_at IS NULL
             OR grant_record.expires_at > clock_timestamp()
           )
         UNION ALL
         SELECT parent.id, effective.path || parent.id
         FROM effective_roles effective
         JOIN roles role_node ON role_node.id = effective.role_id
         JOIN roles parent ON parent.id = role_node.parent_role_id
         WHERE NOT parent.id = ANY(effective.path)
       )
       SELECT request.request_number, requester.email AS requester_email,
              request.tool_name, request.args_hash, approver.key AS approver_role,
              request.created_at, request.expires_at
       FROM approval_requests request
       JOIN users requester ON requester.id = request.requester_id
       JOIN roles approver ON approver.id = request.approver_role_id AND approver.can_approve
       WHERE request.status = 'PENDING' AND request.expires_at > clock_timestamp()
         AND request.requester_id <> $1
         AND EXISTS (SELECT 1 FROM effective_roles WHERE role_id = approver.id)
       ORDER BY request.created_at, request.request_number`,
      [approverId],
    );
    return result.rows.map((row) => ({
      requestNumber: row.request_number,
      requesterEmail: row.requester_email,
      toolName: row.tool_name,
      argsHash: row.args_hash.trim(),
      approverRole: row.approver_role,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
    }));
  }

  async decide(input: DecideApprovalInput): Promise<ApprovalRequest> {
    const client = await this.pool.connect();
    let transactionOpen = false;
    try {
      await client.query('BEGIN');
      transactionOpen = true;
      const selected = await client.query<ApprovalRow>(
        `SELECT request.request_number, request.requester_id, request.tool_name,
                request.args_hash, approver.key AS approver_role, request.status,
                request.created_at, request.expires_at, request.decided_by,
                request.decision_comment, request.used_at
         FROM approval_requests request
         JOIN roles approver ON approver.id = request.approver_role_id
         WHERE request.request_number = $1
         FOR UPDATE OF request`,
        [input.requestNumber],
      );
      const row = selected.rows[0];
      if (!row) {
        throw new ApprovalRequestNotFoundError();
      }
      const request = mapApproval(row);
      const now = new Date();
      if (request.status === 'PENDING' && request.expiresAt.getTime() <= now.getTime()) {
        await client.query(
          `UPDATE approval_requests SET status = 'EXPIRED'
           WHERE request_number = $1 AND status = 'PENDING'`,
          [input.requestNumber],
        );
        await client.query('COMMIT');
        transactionOpen = false;
        throw new ApprovalTransitionError('expired', 'Approval request has expired');
      }

      const next = decideApprovalRequest(
        request,
        input.actorId,
        input.decision,
        input.comment,
        now,
      );
      const updated = await client.query<ApprovalRow>(
        `UPDATE approval_requests request
         SET status = $2, decided_by = $3, decision_comment = $4
         WHERE request.request_number = $1 AND request.status = 'PENDING'
           AND request.requester_id <> $3 AND request.expires_at > clock_timestamp()
           AND EXISTS (
             WITH RECURSIVE effective_roles (role_id, path) AS (
               SELECT role.id, ARRAY[role.id]
               FROM user_roles grant_record
               JOIN roles role ON role.id = grant_record.role_id
               WHERE grant_record.user_id = $3
                 AND (
                   grant_record.expires_at IS NULL
                   OR grant_record.expires_at > clock_timestamp()
                 )
               UNION ALL
               SELECT parent.id, effective.path || parent.id
               FROM effective_roles effective
               JOIN roles role_node ON role_node.id = effective.role_id
               JOIN roles parent ON parent.id = role_node.parent_role_id
               WHERE NOT parent.id = ANY(effective.path)
             )
             SELECT 1
             FROM effective_roles effective
             JOIN roles required_role
               ON required_role.id = request.approver_role_id AND required_role.can_approve
             WHERE effective.role_id = required_role.id
           )
         RETURNING request.request_number, request.requester_id, request.tool_name,
                   request.args_hash,
                   (SELECT key FROM roles WHERE id = request.approver_role_id) AS approver_role,
                   request.status, request.created_at, request.expires_at, request.decided_by,
                   request.decision_comment, request.used_at`,
        [input.requestNumber, next.status, input.actorId, input.comment],
      );
      const decided = updated.rows[0];
      if (!decided) {
        if (request.expiresAt.getTime() <= Date.now()) {
          await client.query(
            `UPDATE approval_requests SET status = 'EXPIRED'
             WHERE request_number = $1 AND status = 'PENDING'
               AND expires_at <= clock_timestamp()`,
            [input.requestNumber],
          );
          await client.query('COMMIT');
          transactionOpen = false;
          throw new ApprovalTransitionError('expired', 'Approval request has expired');
        }
        const eligible = await this.userCanApproveRole(client, input.actorId, request.approverRole);
        if (!eligible) {
          throw new ApprovalRoleRequiredError();
        }
        throw new ApprovalTransitionError(
          'not_pending',
          'Approval request has already been decided',
        );
      }
      await client.query('COMMIT');
      transactionOpen = false;
      return mapApproval(decided);
    } catch (error) {
      if (transactionOpen) {
        await client.query('ROLLBACK');
      }
      throw error;
    } finally {
      client.release();
    }
  }

  private async findActiveRequest(
    client: PoolClient,
    input: ResolveToolApproval,
  ): Promise<ApprovalRow | undefined> {
    const result = await client.query<ApprovalRow>(
      `SELECT request.request_number, request.requester_id, request.tool_name,
              request.args_hash, role.key AS approver_role, request.status,
              request.created_at, request.expires_at, request.decided_by,
              request.decision_comment, request.used_at
       FROM approval_requests request
       JOIN roles role ON role.id = request.approver_role_id
       WHERE request.requester_id = $1 AND request.tool_name = $2
         AND request.args_hash = $3 AND role.key = $4
         AND request.status IN ${ACTIVE_STATUSES}
       ORDER BY request.request_number DESC
       LIMIT 1
       FOR UPDATE OF request`,
      [input.requesterId, input.toolName, input.argsHash, input.approverRole],
    );
    return result.rows[0];
  }

  private async resolveExisting(client: PoolClient, row: ApprovalRow): Promise<ApprovalResolution> {
    if (row.status === 'APPROVED') {
      const approval = mapApproval(row);
      const used = consumeApprovalRequest(
        approval,
        approval.requesterId,
        approval.toolName,
        approval.argsHash,
        new Date(),
      );
      const result = await client.query<ApprovalRow>(
        `UPDATE approval_requests
         SET status = $2, used_at = $3
         WHERE request_number = $1 AND status = 'APPROVED'
         RETURNING request_number, requester_id, tool_name, args_hash,
                   (SELECT key FROM roles WHERE id = approver_role_id) AS approver_role,
                   status, created_at, expires_at, decided_by, decision_comment, used_at`,
        [row.request_number, used.status, used.usedAt],
      );
      const consumed = result.rows[0];
      if (consumed) {
        return { status: 'CONSUMED', request: mapApproval(consumed) };
      }
    }
    return {
      status: row.status as 'PENDING' | 'DENIED' | 'USED',
      request: mapApproval(row),
    };
  }

  private async userCanApproveRole(
    client: PoolClient,
    userId: string,
    roleKey: string,
  ): Promise<boolean> {
    const result = await client.query<{ allowed: boolean }>(
      `WITH RECURSIVE effective_roles (role_id, path) AS (
         SELECT role.id, ARRAY[role.id]
         FROM user_roles grant_record
         JOIN roles role ON role.id = grant_record.role_id
         WHERE grant_record.user_id = $1
           AND (
             grant_record.expires_at IS NULL
             OR grant_record.expires_at > clock_timestamp()
           )
         UNION ALL
         SELECT parent.id, effective.path || parent.id
         FROM effective_roles effective
         JOIN roles role_node ON role_node.id = effective.role_id
         JOIN roles parent ON parent.id = role_node.parent_role_id
         WHERE NOT parent.id = ANY(effective.path)
       )
       SELECT EXISTS (
         SELECT 1
         FROM effective_roles effective
         JOIN roles required_role
           ON required_role.id = effective.role_id
          AND required_role.key = $2 AND required_role.can_approve
       ) AS allowed`,
      [userId, roleKey],
    );
    return result.rows[0]?.allowed === true;
  }
}

function mapApproval(row: ApprovalRow): ApprovalRequest {
  return {
    requestNumber: row.request_number,
    requesterId: row.requester_id,
    toolName: row.tool_name,
    argsHash: row.args_hash.trim(),
    approverRole: row.approver_role,
    status: row.status,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    decidedBy: row.decided_by,
    decisionComment: row.decision_comment,
    usedAt: row.used_at,
  };
}
