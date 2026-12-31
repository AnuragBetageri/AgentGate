import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { InternalServerErrorException } from '@nestjs/common';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import type { AuditWriter } from '@agentgate/server-audit';
import type { ApprovalService } from '@agentgate/server-approval';
import type { AccessPolicyService } from '@agentgate/server-access';
import type { EnabledRegistryTool } from '@agentgate/server-registry';
import { CallMcpToolUseCase } from '../application/call-mcp-tool.use-case';
import { maskToolResult } from '../application/data-loss-prevention';
import type { McpToolRegistry } from '../application/ports/mcp-tool-registry';

export function createMcpGatewayServer(
  agentId: string,
  tokenId: string,
  registry: McpToolRegistry,
  auditWriter: AuditWriter,
  accessPolicy: AccessPolicyService,
  approvals: ApprovalService,
  onToolsListed: (tools: readonly Tool[]) => void = () => undefined,
): Server {
  const callTool = new CallMcpToolUseCase(registry, auditWriter, accessPolicy, approvals);
  const server = new Server(
    { name: 'agentgate', version: '0.1.0' },
    { capabilities: { tools: { listChanged: true } } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools = await listVisibleTools(agentId, await registry.listEnabledTools(), accessPolicy);
    onToolsListed(tools);
    return { tools };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    try {
      return maskToolResult(
        await callTool.execute({
          agentId,
          tokenId,
          toolName: request.params.name,
          arguments: request.params.arguments ?? {},
        }),
      );
    } catch (error) {
      throw new InternalServerErrorException('MCP upstream request failed', { cause: error });
    }
  });

  return server;
}

export async function listVisibleTools(
  agentId: string,
  tools: readonly EnabledRegistryTool[],
  accessPolicy: AccessPolicyService,
): Promise<Tool[]> {
  const visibility = await accessPolicy.visibleTools(
    agentId,
    tools.map(({ server, tool }) => `${server.prefix}__${tool.name}`),
  );
  const visibleTools: Tool[] = [];
  for (const entry of tools) {
    const name = `${entry.server.prefix}__${entry.tool.name}`;
    if (visibility.has(name)) {
      const { title, description, inputSchema, annotations, execution, icons, outputSchema } =
        entry.tool;
      visibleTools.push({
        name,
        inputSchema,
        ...(title === undefined ? {} : { title }),
        ...(description === undefined ? {} : { description }),
        ...(annotations === undefined ? {} : { annotations }),
        ...(execution === undefined ? {} : { execution }),
        ...(icons === undefined ? {} : { icons }),
        ...(outputSchema === undefined ? {} : { outputSchema }),
      });
    }
  }
  return visibleTools;
}
