import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { Server } from 'node:http';
import { Pool } from 'pg';
import { createDemoHttpServer } from './mcp-http-server';
import { createDemoMcpServer } from './postgres-mcp-server';

async function bootstrap(): Promise<void> {
  const connectionString = process.env['AG_DEMO_DATABASE_URL'];
  if (!connectionString) {
    throw new Error('AG_DEMO_DATABASE_URL is required for demo-mcp-postgres');
  }

  const pool = new Pool({ connectionString });

  if (process.env['AG_DEMO_TRANSPORT'] === 'http') {
    const port = Number(process.env['AG_PORT'] ?? 4000);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('AG_PORT must be an integer between 1 and 65535');
    }

    const httpServer = createDemoHttpServer(() => createDemoMcpServer(pool));
    httpServer.listen(port, '0.0.0.0');
    process.once('SIGINT', () => void closeHttpServer(httpServer, pool));
    process.once('SIGTERM', () => void closeHttpServer(httpServer, pool));
    return;
  }

  if (
    process.env['AG_DEMO_TRANSPORT'] !== undefined &&
    process.env['AG_DEMO_TRANSPORT'] !== 'stdio'
  ) {
    throw new Error('AG_DEMO_TRANSPORT must be "stdio" or "http"');
  }

  const mcpServer = createDemoMcpServer(pool);
  await mcpServer.connect(new StdioServerTransport());
  process.once('SIGINT', () => void closeStdioServer(mcpServer, pool));
  process.once('SIGTERM', () => void closeStdioServer(mcpServer, pool));
}

async function closeHttpServer(httpServer: Server, pool: Pool): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    httpServer.close((error) => (error ? reject(error) : resolve()));
  });
  await pool.end();
}

async function closeStdioServer(
  mcpServer: ReturnType<typeof createDemoMcpServer>,
  pool: Pool,
): Promise<void> {
  await mcpServer.close();
  await pool.end();
}

void bootstrap().catch((error: unknown) => {
  console.error('demo-mcp-postgres failed to start', error);
  process.exitCode = 1;
});
