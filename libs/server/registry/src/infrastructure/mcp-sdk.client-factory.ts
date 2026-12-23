import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import { McpClientFactory } from '../application/ports/mcp-client-factory';
import type { RegistryMcpClient } from '../application/ports/mcp-client-factory';
import type { ServerConnection } from '../application/ports/server-registry.repository';

export class McpSdkClientFactory extends McpClientFactory {
  async connect(server: ServerConnection): Promise<RegistryMcpClient> {
    const client = new Client({ name: 'agentgate-mcp-proxy', version: '0.1.0' });
    const transport =
      server.configuration.transport === 'http'
        ? new StreamableHTTPClientTransport(new URL(server.configuration.url), {
            requestInit: { headers: server.credentials },
          })
        : new StdioClientTransport({
            command: server.configuration.command,
            args: [...server.configuration.args],
            cwd: process.cwd(),
            env: {
              ...server.credentials,
              PATH: process.env['PATH'] ?? '',
              AG_DEMO_TRANSPORT: 'stdio',
              AG_LOG_LEVEL: 'silent',
            },
          });

    await client.connect(transport);
    return {
      listTools: async (): Promise<{ tools: Tool[] }> => client.listTools(),
      callTool: async (
        toolName: string,
        arguments_: Record<string, unknown>,
      ): Promise<CallToolResult> => {
        const result = await client.callTool({ name: toolName, arguments: arguments_ });
        if ('toolResult' in result) {
          throw new Error('Task-based upstream tool results are not supported yet');
        }
        return result;
      },
      close: async (): Promise<void> => client.close(),
    };
  }
}
