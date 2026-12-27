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
      `INSERT INTO audit_events (agent_id, server_prefix, tool_name, decision, outcome)
       VALUES ($1, $2, $3, $4, $5)`,
      [event.agentId, event.serverPrefix, event.toolName, event.decision, event.outcome],
    );
  }
}
