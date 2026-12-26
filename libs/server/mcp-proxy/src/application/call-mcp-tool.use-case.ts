import type { AuditEvent } from '@agentgate/server-audit';
import { AuditWriter } from '@agentgate/server-audit';
import type { AccessPolicyService } from '@agentgate/server-access';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { McpUpstreamClientFactory } from './ports/mcp-upstream-client';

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
    private readonly serverPrefix: string,
    private readonly upstreamFactory: McpUpstreamClientFactory,
    private readonly auditWriter: AuditWriter,
    private readonly accessPolicy: AccessPolicyService,
  ) {}

  async execute(input: CallMcpToolInput): Promise<CallToolResult> {
    const decision = await this.accessPolicy.evaluate(
      input.agentId,
      input.toolName,
      input.arguments,
    );
    if (decision.effect !== 'ALLOW') {
      const message =
        decision.effect === 'APPROVAL_REQUIRED'
          ? `Approval required${decision.approverRole ? ` from ${decision.approverRole}` : ''}: ${decision.reason}. The approval workflow is not enabled yet.`
          : `Denied by AgentGate: ${decision.reason}.`;
      await this.writeAudit(input, 'deny', 'failure');
      return {
        content: [{ type: 'text', text: message }],
        isError: true,
      };
    }

    const qualifiedPrefix = `${this.serverPrefix}__`;
    if (
      !input.toolName.startsWith(qualifiedPrefix) ||
      input.toolName.length === qualifiedPrefix.length
    ) {
      await this.writeAudit(input, 'deny', 'failure');
      throw new UnknownUpstreamToolError(input.toolName);
    }

    const upstreamToolName = input.toolName.slice(qualifiedPrefix.length);
    const auditDecision: AuditEvent['decision'] = 'allow';
    let upstream;
    try {
      upstream = await this.upstreamFactory.connect();
    } catch (error) {
      await this.tryWriteAudit(input, auditDecision, 'failure');
      throw error;
    }

    try {
      let result: CallToolResult;
      try {
        result = await upstream.callTool(upstreamToolName, input.arguments);
      } catch (error) {
        await this.tryWriteAudit(input, auditDecision, 'failure');
        throw error;
      }

      await this.writeAudit(input, auditDecision, result.isError === true ? 'failure' : 'success');
      return result;
    } finally {
      await upstream.close();
    }
  }

  private writeAudit(
    input: CallMcpToolInput,
    decision: AuditEvent['decision'],
    outcome: AuditEvent['outcome'],
  ): Promise<void> {
    return this.auditWriter.write({
      agentId: input.agentId,
      serverPrefix: this.serverPrefix,
      toolName: input.toolName,
      decision,
      outcome,
    });
  }

  private async tryWriteAudit(
    input: CallMcpToolInput,
    decision: AuditEvent['decision'],
    outcome: AuditEvent['outcome'],
  ): Promise<void> {
    try {
      await this.writeAudit(input, decision, outcome);
    } catch {
      // Preserve the original upstream error when auditing the failure also fails.
    }
  }
}
