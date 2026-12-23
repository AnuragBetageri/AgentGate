import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import type { ServerConnection } from './server-registry.repository';

export interface RegistryMcpClient {
  listTools(): Promise<{ readonly tools: Tool[] }>;
  callTool(toolName: string, arguments_: Record<string, unknown>): Promise<CallToolResult>;
  close(): Promise<void>;
}

export abstract class McpClientFactory {
  abstract connect(server: ServerConnection): Promise<RegistryMcpClient>;
}
