import type { AuditEvent } from '@agentgate/server-audit';
import { AuditWriter } from '@agentgate/server-audit';
import type { ApprovalService } from '@agentgate/server-approval';
import type { AccessPolicyService } from '@agentgate/server-access';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { performance } from 'node:perf_hooks';
import { containsOutboundSecret } from './data-loss-prevention';
import { McpToolRegistry } from './ports/mcp-tool-registry';

export interface CallMcpToolInput {
  readonly agentId: string;
  readonly tokenId: string;
  readonly toolName: string;
  readonly arguments: Record<string, unknown>;
}

export class UnknownUpstreamToolError extends Error {
  constructor(toolName: string) {
    super(`Unknown upstream tool: ${toolName}`);
    this.name = 'UnknownUpstreamToolError';
  }
}

export class CallMcpToolUseCase {
  constructor(
    private readonly registry: McpToolRegistry,
    private readonly auditWriter: AuditWriter,
    private readonly accessPolicy: AccessPolicyService,
    private readonly approvals: ApprovalService,
  ) {}

  async execute(input: CallMcpToolInput): Promise<CallToolResult> {
    const startedAt = performance.now();
    const qualified = splitQualifiedToolName(input.toolName);
    const decision = await this.accessPolicy.evaluate(
      input.agentId,
      input.toolName,
      input.arguments,
    );
    const denialReason =
      decision.effect === 'DENY'
        ? decision.reason
        : containsOutboundSecret(input.arguments)
          ? 'DLP blocked suspected credentials in tool arguments'
          : undefined;
    if (denialReason !== undefined) {
      const serverPrefix = qualified?.prefix ?? 'unknown';
      await this.writeAudit(input, serverPrefix, 'deny', 'failure', denialReason, startedAt);
      return {
        content: [{ type: 'text', text: `Denied by AgentGate: ${denialReason}.` }],
        isError: true,
      };
    }

    if (decision.effect === 'APPROVAL_REQUIRED') {
      if (!decision.approverRole) {
        throw new Error(`Approval policy for ${input.toolName} has no approver role`);
      }
      const approval = await this.approvals.resolveToolCall(
        input.agentId,
        input.toolName,
        input.arguments,
        decision.approverRole,
      );
      if (approval.status !== 'CONSUMED') {
        const serverPrefix = qualified?.prefix ?? 'unknown';
        const denied = approval.status === 'DENIED' || approval.status === 'USED';
        await this.writeAudit(
          input,
          serverPrefix,
          'approval_required',
          denied ? 'failure' : 'pending',
          approval.status === 'PENDING'
            ? decision.reason
            : `Approval request ${approval.status.toLowerCase()}`,
          startedAt,
        );
        const message =
          approval.status === 'PENDING'
            ? `Approval request #${approval.request.requestNumber} is pending for role ${approval.request.approverRole} until ${approval.request.expiresAt.toISOString()}.`
            : approval.status === 'DENIED'
              ? `Approval request #${approval.request.requestNumber} was denied.`
              : `Approval request #${approval.request.requestNumber} has already been used.`;
        return { content: [{ type: 'text', text: message }], isError: true };
      }
    }

    const match = qualified
      ? await this.registry.findEnabledTool(qualified.prefix, qualified.toolName)
      : undefined;
    if (!qualified || !match) {
      const serverPrefix = qualified?.prefix ?? 'unknown';
      await this.writeAudit(
        input,
        serverPrefix,
        'deny',
        'failure',
        'Unknown upstream tool',
        startedAt,
      );
      throw new UnknownUpstreamToolError(input.toolName);
    }

    const auditDecision: AuditEvent['decision'] = 'allow';
    let upstream;
    try {
      upstream = await this.registry.connect(match.server.id);
    } catch (error) {
      await this.tryWriteAudit(
        input,
        match.server.prefix,
        auditDecision,
        'failure',
        'Upstream connection failed',
        startedAt,
      );
      throw error;
    }

    try {
      let result: CallToolResult;
      try {
        result = await upstream.callTool(match.tool.name, input.arguments);
      } catch (error) {
        await this.tryWriteAudit(
          input,
          match.server.prefix,
          auditDecision,
          'failure',
          'Upstream tool call failed',
          startedAt,
        );
        throw error;
      }

      await this.writeAudit(
        input,
        match.server.prefix,
        auditDecision,
        result.isError === true ? 'failure' : 'success',
        result.isError === true ? 'Upstream returned an MCP error' : 'Tool call succeeded',
        startedAt,
      );
      return result;
    } finally {
      await upstream.close();
    }
  }

  private writeAudit(
    input: CallMcpToolInput,
    serverPrefix: string,
    decision: AuditEvent['decision'],
    outcome: AuditEvent['outcome'],
    reason: string,
    startedAt: number,
  ): Promise<void> {
    return this.auditWriter.write({
      agentId: input.agentId,
      tokenId: input.tokenId,
      serverPrefix,
      toolName: input.toolName,
      decision,
      outcome,
      reason,
      latencyMs: elapsedMilliseconds(startedAt),
    });
  }

  private async tryWriteAudit(
    input: CallMcpToolInput,
    serverPrefix: string,
    decision: AuditEvent['decision'],
    outcome: AuditEvent['outcome'],
    reason: string,
    startedAt: number,
  ): Promise<void> {
    try {
      await this.writeAudit(input, serverPrefix, decision, outcome, reason, startedAt);
    } catch {
      // Preserve the original upstream error when auditing the failure also fails.
    }
  }
}

function elapsedMilliseconds(startedAt: number): number {
  return Math.max(0, Math.round(performance.now() - startedAt));
}

export function splitQualifiedToolName(
  toolName: string,
): { readonly prefix: string; readonly toolName: string } | undefined {
  const separator = toolName.indexOf('__');
  if (separator <= 0 || separator === toolName.length - 2) {
    return undefined;
  }
  return {
    prefix: toolName.slice(0, separator),
    toolName: toolName.slice(separator + 2),
  };
}
