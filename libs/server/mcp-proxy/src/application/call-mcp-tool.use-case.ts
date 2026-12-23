import type { AuditEvent } from '@agentgate/server-audit';
import { AuditWriter } from '@agentgate/server-audit';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { performance } from 'node:perf_hooks';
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
  ) {}

  async execute(input: CallMcpToolInput): Promise<CallToolResult> {
    const startedAt = performance.now();
    const qualified = splitQualifiedToolName(input.toolName);
    const match = qualified
      ? await this.registry.findEnabledTool(qualified.prefix, qualified.toolName)
      : undefined;
    if (!qualified || !match) {
      const serverPrefix = qualified?.prefix ?? 'unknown';
      await this.auditWriter.write({
        agentId: input.agentId,
        tokenId: input.tokenId,
        serverPrefix,
        toolName: input.toolName,
        decision: 'deny',
        outcome: 'failure',
        reason: 'Unknown upstream tool',
        latencyMs: elapsedMilliseconds(startedAt),
      });
      throw new UnknownUpstreamToolError(input.toolName);
    }

    const decision: AuditEvent['decision'] = 'allow';
    let upstream;
    try {
      upstream = await this.registry.connect(match.server.id);
    } catch (error) {
      await this.writeAudit(
        input,
        match.server.prefix,
        decision,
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
        await this.writeAudit(
          input,
          match.server.prefix,
          decision,
          'failure',
          'Upstream tool call failed',
          startedAt,
        );
        throw error;
      }

      await this.writeAudit(
        input,
        match.server.prefix,
        decision,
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
