import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Pool } from 'pg';
import { z } from 'zod';

export function assertReadOnlyQuery(sql: string): void {
  if (!/^\s*SELECT\b/i.test(sql) || /[;]/.test(sql) || /--|\/\*/.test(sql)) {
    throw new Error('Only a single SELECT statement is allowed');
  }
}

export function createDemoMcpServer(pool: Pool): McpServer {
  const server = new McpServer({
    name: 'agentgate-demo-postgres',
    version: '0.1.0',
  });

  server.registerTool(
    'list_tables',
    {
      title: 'List tables',
      description: 'List table names in the public schema.',
      annotations: { readOnlyHint: true },
    },
    async () => {
      const { rows } = await pool.query<{ table_name: string }>(
        `SELECT table_name
         FROM information_schema.tables
         WHERE table_schema = 'public'
         ORDER BY table_name`,
      );
      return { content: [{ type: 'text', text: JSON.stringify(rows) }] };
    },
  );

  server.registerTool(
    'query',
    {
      title: 'Run a read-only query',
      description: 'Run a SQL query in a read-only transaction.',
      inputSchema: { sql: z.string().min(1) },
      annotations: { readOnlyHint: true },
    },
    async ({ sql }) => {
      assertReadOnlyQuery(sql);
      const client = await pool.connect();
      try {
        await client.query('BEGIN READ ONLY');
        const { rows } = await client.query(sql);
        await client.query('COMMIT');
        return { content: [{ type: 'text', text: JSON.stringify(rows) }] };
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
  );

  return server;
}
