import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import type { AuditWriter } from '@agentgate/server-audit';
import type { ApprovalService } from '@agentgate/server-approval';
import type { AccessPolicyService } from '@agentgate/server-access';
import { CallMcpToolUseCase } from '../application/call-mcp-tool.use-case';
import type { McpToolRegistry } from '../application/ports/mcp-tool-registry';

export function createMcpGatewayServer(
  agentId: string,
  tokenId: string,
  registry: McpToolRegistry,
  auditWriter: AuditWriter,
  accessPolicy: AccessPolicyService,
  approvals: ApprovalService,
): Server {
  const callTool = new CallMcpToolUseCase(registry, auditWriter, accessPolicy, approvals);
  const server = new Server(
    { name: 'agentgate', version: '0.1.0' },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools = await registry.listEnabledTools();
    const visibleTools: Tool[] = [];
    for (const entry of tools) {
      const name = `${entry.server.prefix}__${entry.tool.name}`;
      if (await accessPolicy.isToolVisible(agentId, name)) {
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
    return { tools: visibleTools };
  });

  server.setRequestHandler(CallToolRequestSchema, (request) =>
    callTool.execute({
      agentId,
      tokenId,
      toolName: request.params.name,
      arguments: request.params.arguments ?? {},
    }),
  );

  return server;
}
