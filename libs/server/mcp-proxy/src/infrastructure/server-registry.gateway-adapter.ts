import { ServerRegistryService } from '@agentgate/server-registry';
import { McpToolRegistry } from '../application/ports/mcp-tool-registry';

export class ServerRegistryGatewayAdapter extends McpToolRegistry {
  constructor(private readonly registry: ServerRegistryService) {
    super();
  }

  listEnabledTools() {
    return this.registry.listEnabledTools();
  }

  findEnabledTool(prefix: string, toolName: string) {
    return this.registry.findEnabledTool(prefix, toolName);
  }

  connect(serverId: string) {
    return this.registry.connect(serverId);
  }
}
