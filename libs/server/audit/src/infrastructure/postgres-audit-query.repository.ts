import type { Pool, QueryResultRow } from 'pg';
import type {
  AuditEvent,
  AuditRecord,
  AuditSearchFilters,
  DashboardStats,
} from '../application/audit-event';
import { AuditQueryRepository } from '../application/ports/audit-query.repository';

interface AuditRow extends QueryResultRow {
  id: string;
  agent_id: string;
  token_id: string | null;
  server_prefix: string;
  tool_name: string;
  decision: AuditEvent['decision'];
  outcome: AuditEvent['outcome'];
  reason: string;
  latency_ms: number;
  created_at: Date;
}

interface DashboardRow extends QueryResultRow {
  calls_today: number;
  denials_today: number;
  pending_approvals: number;
  active_users: number;
  top_tools: Array<{ toolName: string; calls: number }>;
  recent_activity: Array<{
    id: string;
    userId: string;
    tokenId: string | null;
    serverPrefix: string;
    toolName: string;
    decision: AuditEvent['decision'];
    outcome: AuditEvent['outcome'];
    reason: string;
    latencyMs: number;
    createdAt: string;
  }>;
}

export class PostgresAuditQueryRepository extends AuditQueryRepository {
  constructor(private readonly pool: Pool) {
    super();
  }

  async search(filters: AuditSearchFilters): Promise<AuditRecord[]> {
    const conditions: string[] = [];
    const values: unknown[] = [];
    const add = (value: unknown): string => {
      values.push(value);
      return `$${values.length}`;
    };

    if (filters.userId !== undefined) {
      conditions.push(`agent_id = ${add(filters.userId)}`);
    }
    if (filters.toolName !== undefined) {
      conditions.push(`tool_name = ${add(filters.toolName)}`);
    }
    if (filters.decision !== undefined) {
      conditions.push(`decision = ${add(filters.decision)}`);
    }
    if (filters.from !== undefined) {
      conditions.push(`created_at >= ${add(filters.from)}::timestamptz`);
    }
    if (filters.to !== undefined) {
      conditions.push(`created_at <= ${add(filters.to)}::timestamptz`);
    }
    if (filters.cursor !== undefined) {
      const createdAt = add(filters.cursor.createdAt);
      const id = add(filters.cursor.id);
      conditions.push(`(created_at, id) < (${createdAt}::timestamptz, ${id}::uuid)`);
    }
    const limit = add(filters.limit);
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = await this.pool.query<AuditRow>(
      `SELECT id, agent_id, token_id, server_prefix, tool_name, decision, outcome,
              reason, latency_ms, created_at
       FROM audit_events
       ${where}
       ORDER BY created_at DESC, id DESC
       LIMIT ${limit}`,
      values,
    );
    return result.rows.map(mapAuditRecord);
  }

  async dashboard(): Promise<DashboardStats> {
    const result = await this.pool.query<DashboardRow>(
      `WITH day_start AS (
         SELECT date_trunc('day', clock_timestamp()) AS value
       )
       SELECT
         (SELECT count(*)::int FROM audit_events, day_start
          WHERE created_at >= day_start.value) AS calls_today,
         (SELECT count(*)::int FROM audit_events, day_start
          WHERE created_at >= day_start.value AND decision = 'deny') AS denials_today,
         (SELECT count(*)::int FROM approval_requests
          WHERE status = 'PENDING' AND expires_at > clock_timestamp()) AS pending_approvals,
         (SELECT count(*)::int FROM users WHERE is_active) AS active_users,
         COALESCE((
           SELECT jsonb_agg(jsonb_build_object('toolName', top.tool_name, 'calls', top.calls))
           FROM (
             SELECT tool_name, count(*)::int AS calls
             FROM audit_events, day_start
             WHERE created_at >= day_start.value
             GROUP BY tool_name
             ORDER BY calls DESC, tool_name
             LIMIT 5
           ) top
         ), '[]'::jsonb) AS top_tools,
         COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
             'id', recent.id,
             'userId', recent.agent_id,
             'tokenId', recent.token_id,
             'serverPrefix', recent.server_prefix,
             'toolName', recent.tool_name,
             'decision', recent.decision,
             'outcome', recent.outcome,
             'reason', recent.reason,
             'latencyMs', recent.latency_ms,
             'createdAt', recent.created_at
           ) ORDER BY recent.created_at DESC, recent.id DESC)
           FROM (
             SELECT * FROM audit_events
             ORDER BY created_at DESC, id DESC
             LIMIT 10
           ) recent
         ), '[]'::jsonb) AS recent_activity`,
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error('Dashboard query did not return a result');
    }
    return {
      callsToday: row.calls_today,
      denialsToday: row.denials_today,
      pendingApprovals: row.pending_approvals,
      activeUsers: row.active_users,
      topTools: row.top_tools,
      recentActivity: row.recent_activity.map((record) => ({
        ...record,
        createdAt: new Date(record.createdAt),
      })),
    };
  }
}

function mapAuditRecord(row: AuditRow): AuditRecord {
  return {
    id: row.id,
    userId: row.agent_id,
    tokenId: row.token_id,
    serverPrefix: row.server_prefix,
    toolName: row.tool_name,
    decision: row.decision,
    outcome: row.outcome,
    reason: row.reason,
    latencyMs: row.latency_ms,
    createdAt: row.created_at,
  };
}
