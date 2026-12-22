import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import type { AuditWriter } from '@agentgate/server-audit';
import type { AccessPolicyService } from '@agentgate/server-access';
import { CallMcpToolUseCase } from '../application/call-mcp-tool.use-case';
import type { McpUpstreamClientFactory } from '../application/ports/mcp-upstream-client';

export function createMcpGatewayServer(
  agentId: string,
  serverPrefix: string,
  upstreamFactory: McpUpstreamClientFactory,
  auditWriter: AuditWriter,
  accessPolicy: AccessPolicyService,
): Server {
  const callTool = new CallMcpToolUseCase(serverPrefix, upstreamFactory, auditWriter);
  const server = new Server(
    { name: 'agentgate', version: '0.1.0' },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const upstream = await upstreamFactory.connect();
    try {
      const { tools } = await upstream.listTools();
      const visibleTools: Tool[] = [];
      for (const tool of tools) {
        const name = `${serverPrefix}__${tool.name}`;
        if (await accessPolicy.isToolVisible(agentId, name)) {
          visibleTools.push({ ...tool, name });
        }
      }
      return { tools: visibleTools };
    } finally {
      await upstream.close();
    }
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const arguments_ = request.params.arguments ?? {};
    const decision = await accessPolicy.evaluate(agentId, request.params.name, arguments_);
    if (decision.effect !== 'ALLOW') {
      const message =
        decision.effect === 'APPROVAL_REQUIRED'
          ? `Approval required${decision.approverRole ? ` from ${decision.approverRole}` : ''}: ${decision.reason}. The approval workflow is not enabled yet.`
          : `Denied by AgentGate: ${decision.reason}.`;
      await auditWriter.write({
        agentId,
        serverPrefix,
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
