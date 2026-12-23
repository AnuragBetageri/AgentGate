import type { AuditEvent } from '../application/audit-event';
import { AuditWriter } from '../application/ports/audit-writer';

export interface AuditEventQueryExecutor {
  query(query: string, values: unknown[]): Promise<unknown>;
}

export class PostgresAuditWriter extends AuditWriter {
  constructor(private readonly pool: AuditEventQueryExecutor) {
    super();
  }

  async write(event: AuditEvent): Promise<void> {
    await this.pool.query(
      `INSERT INTO audit_events
         (agent_id, token_id, server_prefix, tool_name, decision, outcome, reason, latency_ms)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        event.agentId,
        event.tokenId,
        event.serverPrefix,
        event.toolName,
        event.decision,
        event.outcome,
        event.reason,
        event.latencyMs,
      ],
    );
  }
}
