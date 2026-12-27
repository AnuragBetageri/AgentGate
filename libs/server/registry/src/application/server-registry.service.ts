import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ToolSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import { CredentialEncryptor } from './ports/credential-encryptor';
import { McpClientFactory } from './ports/mcp-client-factory';
import {
  ServerRegistryRepository,
  type EnabledRegistryTool,
  type RegisterServerInput,
  type RegistryServer,
  type RegistryTool,
  type ServerConnection,
  type ToolRiskLevel,
} from './ports/server-registry.repository';

export class ServerRegistryService {
  constructor(
    private readonly repository: ServerRegistryRepository,
    private readonly encryptor: CredentialEncryptor,
    private readonly clientFactory: McpClientFactory,
  ) {}

  register(
    server: RegisterServerInput,
    credentials: Readonly<Record<string, string>>,
  ): Promise<RegistryServer> {
    return this.repository.registerServer(server, this.encryptor.encrypt(credentials));
  }

  listServers(): Promise<RegistryServer[]> {
    return this.repository.listServers();
  }

  async replaceCredentials(
    serverId: string,
    credentials: Readonly<Record<string, string>>,
  ): Promise<void> {
    if (
      !(await this.repository.replaceCredentials(serverId, this.encryptor.encrypt(credentials)))
    ) {
      throw new NotFoundException('MCP server not found');
    }
  }

  async listTools(serverId: string): Promise<RegistryTool[]> {
    const tools = await this.repository.listTools(serverId);
    if (!tools) {
      throw new NotFoundException('MCP server not found');
    }
    return tools;
  }

  async discoverTools(serverId: string): Promise<RegistryTool[]> {
    const connection = await this.getConnection(serverId);
    const client = await this.clientFactory.connect(connection);
    try {
      const { tools } = await client.listTools();
      const discovered = tools.map(toDiscoveredTool);
      if (!(await this.repository.saveDiscoveredTools(serverId, discovered))) {
        throw new NotFoundException('MCP server not found');
      }
    } finally {
      await client.close();
    }
    return this.listTools(serverId);
  }

  async setToolState(
    serverId: string,
    toolName: string,
    enabled: boolean,
    riskLevel: ToolRiskLevel,
  ): Promise<void> {
    if (!(await this.repository.setToolState(serverId, toolName, enabled, riskLevel))) {
      throw new NotFoundException('Discovered MCP tool not found');
    }
  }

  listEnabledTools(): Promise<EnabledRegistryTool[]> {
    return this.repository.listEnabledTools();
  }

  findEnabledTool(prefix: string, toolName: string): Promise<EnabledRegistryTool | undefined> {
    return this.repository.findEnabledTool(prefix, toolName);
  }

  async connect(serverId: string) {
    return this.clientFactory.connect(await this.getConnection(serverId));
  }

  private async getConnection(serverId: string): Promise<ServerConnection> {
    const saved = await this.repository.findConnection(serverId);
    if (!saved) {
      throw new NotFoundException('MCP server not found or credentials are not configured');
    }
    return { ...saved.server, credentials: this.encryptor.decrypt(saved.credentials) };
  }
}

function toDiscoveredTool(tool: Tool): Tool {
  if (typeof tool.name !== 'string' || tool.name.length < 1 || tool.name.length > 128) {
    throw new BadRequestException('Upstream returned a tool with an invalid name');
  }
  return ToolSchema.parse(tool);
}
