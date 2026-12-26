import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Pool } from 'pg';
import { createDemoHttpServer } from './mcp-http-server';
import { createDemoMcpServer } from './postgres-mcp-server';

function fakePool(): Pool {
  const client = {
    query: vi.fn(async (sql: string) => ({ rows: sql.startsWith('SELECT') ? [{ one: 1 }] : [] })),
    release: vi.fn(),
  };
  return { connect: vi.fn(async () => client) } as unknown as Pool;
}

describe('createDemoHttpServer', () => {
  let httpServer: Server;
  let baseUrl: string;

  beforeEach(async () => {
    httpServer = createDemoHttpServer(() => createDemoMcpServer(fakePool()));
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    httpServer.closeAllConnections();
    await new Promise<void>((resolve, reject) => {
      httpServer.close((error) => (error ? reject(error) : resolve()));
    });
  });

  it('serves a whole MCP session, which spans several HTTP requests', async () => {
    const client = new Client({ name: 'spec', version: '0.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`)));

    try {
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).toEqual(['list_tables', 'query']);

      const result = await client.callTool({
        name: 'query',
        arguments: { sql: 'SELECT 1 AS one' },
      });
      expect(result.content).toEqual([{ type: 'text', text: '[{"one":1}]' }]);
    } finally {
      await client.close();
    }
  });

  it.each(['GET', 'DELETE'])(
    'answers %s /mcp with 405 because the server is stateless',
    async (method) => {
      const response = await fetch(`${baseUrl}/mcp`, { method });

      expect(response.status).toBe(405);
      expect(response.headers.get('allow')).toBe('POST');
    },
  );

  it('answers /healthz without touching the database', async () => {
    const response = await fetch(`${baseUrl}/healthz`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });

  it('answers unknown paths with 404', async () => {
    const response = await fetch(`${baseUrl}/nope`);

    expect(response.status).toBe(404);
  });
});
