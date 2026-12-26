import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import type { McpUpstreamClient } from '../application/ports/mcp-upstream-client';
import { McpUpstreamClientFactory } from '../application/ports/mcp-upstream-client';

export interface StdioMcpUpstreamOptions {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly databaseUrl: string;
}

export class StdioMcpUpstreamClientFactory extends McpUpstreamClientFactory {
  constructor(private readonly options: StdioMcpUpstreamOptions) {
    super();
  }

  async connect(): Promise<McpUpstreamClient> {
    const client = new Client({ name: 'agentgate-mcp-proxy', version: '0.1.0' });
    const transport = new StdioClientTransport({
      command: this.options.command,
      args: [...this.options.args],
      cwd: this.options.cwd,
      env: {
        AG_DEMO_DATABASE_URL: this.options.databaseUrl,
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
