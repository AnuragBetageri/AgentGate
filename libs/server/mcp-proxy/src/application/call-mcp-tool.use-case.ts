import type { AuditEvent } from '@agentgate/server-audit';
import { AuditWriter } from '@agentgate/server-audit';
import type { AccessPolicyService } from '@agentgate/server-access';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { McpToolRegistry } from './ports/mcp-tool-registry';

export interface CallMcpToolInput {
  readonly agentId: string;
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
  ) {}

  async execute(input: CallMcpToolInput): Promise<CallToolResult> {
    const decision = await this.accessPolicy.evaluate(
      input.agentId,
      input.toolName,
      input.arguments,
    );
    const qualified = splitQualifiedToolName(input.toolName);
    if (decision.effect !== 'ALLOW') {
      const serverPrefix = qualified?.prefix ?? 'unknown';
      const message =
        decision.effect === 'APPROVAL_REQUIRED'
          ? `Approval required${decision.approverRole ? ` from ${decision.approverRole}` : ''}: ${decision.reason}. The approval workflow is not enabled yet.`
          : `Denied by AgentGate: ${decision.reason}.`;
      await this.writeAudit(input, serverPrefix, 'deny', 'failure');
      return {
        content: [{ type: 'text', text: message }],
        isError: true,
      };
    }

    const match = qualified
      ? await this.registry.findEnabledTool(qualified.prefix, qualified.toolName)
      : undefined;
    if (!qualified || !match) {
      const serverPrefix = qualified?.prefix ?? 'unknown';
      await this.writeAudit(input, serverPrefix, 'deny', 'failure');
      throw new UnknownUpstreamToolError(input.toolName);
    }

    const auditDecision: AuditEvent['decision'] = 'allow';
    let upstream;
    try {
      upstream = await this.registry.connect(match.server.id);
    } catch (error) {
      await this.tryWriteAudit(input, match.server.prefix, auditDecision, 'failure');
      throw error;
    }

    try {
      let result: CallToolResult;
      try {
        result = await upstream.callTool(match.tool.name, input.arguments);
      } catch (error) {
        await this.tryWriteAudit(input, match.server.prefix, auditDecision, 'failure');
        throw error;
      }

      await this.writeAudit(
        input,
        match.server.prefix,
        auditDecision,
        result.isError === true ? 'failure' : 'success',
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
  ): Promise<void> {
    return this.auditWriter.write({
      agentId: input.agentId,
      serverPrefix,
      toolName: input.toolName,
      decision,
      outcome,
    });
  }

  private async tryWriteAudit(
    input: CallMcpToolInput,
    serverPrefix: string,
    decision: AuditEvent['decision'],
    outcome: AuditEvent['outcome'],
  ): Promise<void> {
    try {
      await this.writeAudit(input, serverPrefix, decision, outcome);
    } catch {
      // Preserve the original upstream error when auditing the failure also fails.
    }
  }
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
