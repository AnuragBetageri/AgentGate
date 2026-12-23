import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import type { AuditWriter } from '@agentgate/server-audit';
import type { AccessPolicyService } from '@agentgate/server-access';
import { CallMcpToolUseCase, splitQualifiedToolName } from '../application/call-mcp-tool.use-case';
import type { McpToolRegistry } from '../application/ports/mcp-tool-registry';

export function createMcpGatewayServer(
  agentId: string,
  registry: McpToolRegistry,
  auditWriter: AuditWriter,
  accessPolicy: AccessPolicyService,
): Server {
  const callTool = new CallMcpToolUseCase(registry, auditWriter);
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

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const arguments_ = request.params.arguments ?? {};
    const decision = await accessPolicy.evaluate(agentId, request.params.name, arguments_);
    if (decision.effect !== 'ALLOW') {
      const message =
        decision.effect === 'APPROVAL_REQUIRED'
          ? `Approval required${decision.approverRole ? ` from ${decision.approverRole}` : ''}: ${decision.reason}. The approval workflow is not enabled yet.`
          : `Denied by AgentGate: ${decision.reason}.`;
      const prefix = splitQualifiedToolName(request.params.name)?.prefix ?? 'unknown';
      await auditWriter.write({
        agentId,
        serverPrefix: prefix,
        toolName: request.params.name,
        decision: 'deny',
        outcome: 'failure',
      });
      return {
        content: [{ type: 'text', text: message }],
        isError: true,
      };
    }

    return callTool.execute({
      agentId,
      toolName: request.params.name,
      arguments: arguments_,
    });
  });

  return server;
}
