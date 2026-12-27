import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';

export interface McpUpstreamClient {
  listTools(): Promise<{ readonly tools: Tool[] }>;
  callTool(toolName: string, arguments_: Record<string, unknown>): Promise<CallToolResult>;
  close(): Promise<void>;
}

export abstract class McpUpstreamClientFactory {
  abstract connect(): Promise<McpUpstreamClient>;
}
