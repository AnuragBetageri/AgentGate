import type { AuditEvent } from '@agentgate/server-audit';
import { AuditWriter } from '@agentgate/server-audit';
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
  ) {}

  async execute(input: CallMcpToolInput): Promise<CallToolResult> {
    const qualifiedPrefix = `${this.serverPrefix}__`;
    if (
      !input.toolName.startsWith(qualifiedPrefix) ||
      input.toolName.length === qualifiedPrefix.length
    ) {
      await this.auditWriter.write({
        agentId: input.agentId,
        serverPrefix: this.serverPrefix,
        toolName: input.toolName,
        decision: 'deny',
        outcome: 'failure',
      });
      throw new UnknownUpstreamToolError(input.toolName);
    }

    const upstreamToolName = input.toolName.slice(qualifiedPrefix.length);
    const decision: AuditEvent['decision'] = 'allow';
    let upstream;
    try {
      upstream = await this.upstreamFactory.connect();
    } catch (error) {
      await this.writeAudit(input, decision, 'failure');
      throw error;
    }

    try {
      let result: CallToolResult;
      try {
        result = await upstream.callTool(upstreamToolName, input.arguments);
      } catch (error) {
        await this.writeAudit(input, decision, 'failure');
        throw error;
      }

      await this.writeAudit(input, decision, result.isError === true ? 'failure' : 'success');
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
}
