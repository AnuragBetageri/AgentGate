/**
 * The apps/demo-mcp-postgres/src folder implements the demo PostgreSQL MCP upstream.
 * This file exposes its stateless HTTP endpoint and health check. Each POST uses a
 * fresh MCP server and transport because the SDK handles one request per transport.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

export function createDemoHttpServer(createMcpServer: () => McpServer): Server {
  return createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/healthz') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ status: 'ok' }));
      return;
    }

    if (request.url === '/mcp') {
      if (request.method === 'POST') {
        void handleMcpRequest(createMcpServer, request, response);
        return;
      }

      // No sessions means no standalone SSE stream (GET) and nothing to terminate (DELETE).
      response.writeHead(405, { allow: 'POST', 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          jsonrpc: '2.0',
          error: { code: -32000, message: 'Method not allowed.' },
          id: null,
        }),
      );
      return;
    }

    response.writeHead(404);
    response.end();
  });
}

async function handleMcpRequest(
  createMcpServer: () => McpServer,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const mcpServer = createMcpServer();
  // Omitting sessionIdGenerator selects the SDK's stateless mode.
  const transport = new StreamableHTTPServerTransport();
  response.on('close', () => {
    mcpServer.close().catch((error: unknown) => console.error('MCP server close failed', error));
  });

  try {
    await mcpServer.connect(transport);
    await transport.handleRequest(request, response);
  } catch (error) {
    console.error('MCP request failed', error);
    if (!response.headersSent) {
      response.writeHead(500);
      response.end();
    }
  }
}
