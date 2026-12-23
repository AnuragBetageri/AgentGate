import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import type { AuditWriter } from '@agentgate/server-audit';
import type { ApprovalService } from '@agentgate/server-approval';
import type { AccessPolicyService } from '@agentgate/server-access';
import { performance } from 'node:perf_hooks';
import { CallMcpToolUseCase, splitQualifiedToolName } from '../application/call-mcp-tool.use-case';
import type { McpToolRegistry } from '../application/ports/mcp-tool-registry';

export function createMcpGatewayServer(
  agentId: string,
  tokenId: string,
  registry: McpToolRegistry,
  auditWriter: AuditWriter,
  accessPolicy: AccessPolicyService,
  approvals: ApprovalService,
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
    const startedAt = performance.now();
    const arguments_ = request.params.arguments ?? {};
    const decision = await accessPolicy.evaluate(agentId, request.params.name, arguments_);
    if (decision.effect === 'DENY') {
      const prefix = splitQualifiedToolName(request.params.name)?.prefix ?? 'unknown';
      await auditWriter.write({
        agentId,
        tokenId,
        serverPrefix: prefix,
        toolName: request.params.name,
        decision: 'deny',
        outcome: 'failure',
        reason: decision.reason,
        latencyMs: elapsedMilliseconds(startedAt),
      });
      return {
        content: [{ type: 'text', text: `Denied by AgentGate: ${decision.reason}.` }],
        isError: true,
      };
    }

    if (decision.effect === 'APPROVAL_REQUIRED') {
      if (!decision.approverRole) {
        throw new Error(`Approval policy for ${request.params.name} has no approver role`);
      }
      const approval = await approvals.resolveToolCall(
        agentId,
        request.params.name,
        arguments_,
        decision.approverRole,
      );
      if (approval.status !== 'CONSUMED') {
        const prefix = splitQualifiedToolName(request.params.name)?.prefix ?? 'unknown';
        const denied = approval.status === 'DENIED' || approval.status === 'USED';
        await auditWriter.write({
          agentId,
          tokenId,
          serverPrefix: prefix,
          toolName: request.params.name,
          decision: 'approval_required',
          outcome: denied ? 'failure' : 'pending',
          reason:
            approval.status === 'PENDING'
              ? decision.reason
              : `Approval request ${approval.status.toLowerCase()}`,
          latencyMs: elapsedMilliseconds(startedAt),
        });
        const message =
          approval.status === 'PENDING'
            ? `Approval request #${approval.request.requestNumber} is pending for role ${approval.request.approverRole} until ${approval.request.expiresAt.toISOString()}.`
            : approval.status === 'DENIED'
              ? `Approval request #${approval.request.requestNumber} was denied.`
              : `Approval request #${approval.request.requestNumber} has already been used.`;
        return { content: [{ type: 'text', text: message }], isError: true };
      }
    }

    return callTool.execute({
      agentId,
      tokenId,
      toolName: request.params.name,
      arguments: arguments_,
    });
  });

  return server;
}

function elapsedMilliseconds(startedAt: number): number {
  return Math.max(0, Math.round(performance.now() - startedAt));
}
