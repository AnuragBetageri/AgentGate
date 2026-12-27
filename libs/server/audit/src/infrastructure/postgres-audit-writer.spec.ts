import { PostgresAuditWriter } from './postgres-audit-writer';

describe('PostgresAuditWriter', () => {
  it('uses parameterized values for audit data', async () => {
    const calls: Array<{ query: string; values: unknown[] }> = [];
    const writer = new PostgresAuditWriter({
      query: async (query, values) => {
        calls.push({ query, values });
      },
    });

    await writer.write({
      agentId: 'agent-1',
      tokenId: 'token-1',
      serverPrefix: 'pgdemo',
      toolName: "pgdemo__query'); DROP TABLE audit_events; --",
      decision: 'allow',
      outcome: 'success',
      reason: 'Tool call succeeded',
      latencyMs: 42,
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.query).toContain('VALUES ($1, $2, $3, $4, $5, $6, $7, $8)');
    expect(calls[0]?.query).not.toContain('DROP TABLE');
    expect(calls[0]?.values).toEqual([
      'agent-1',
      'token-1',
      'pgdemo',
      "pgdemo__query'); DROP TABLE audit_events; --",
      'allow',
      'success',
      'Tool call succeeded',
      42,
    ]);
  });
});
