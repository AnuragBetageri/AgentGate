import type { EnabledRegistryTool, RegistryMcpClient } from '@agentgate/server-registry';

export abstract class McpToolRegistry {
  abstract listEnabledTools(): Promise<EnabledRegistryTool[]>;
  abstract findEnabledTool(
    prefix: string,
    toolName: string,
  ): Promise<EnabledRegistryTool | undefined>;
  abstract connect(serverId: string): Promise<RegistryMcpClient>;
}
