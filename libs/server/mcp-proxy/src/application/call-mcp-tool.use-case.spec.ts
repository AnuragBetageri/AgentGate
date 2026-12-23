import type { AuditEvent } from '@agentgate/server-audit';
import { AuditWriter } from '@agentgate/server-audit';
import type { ApprovalService } from '@agentgate/server-approval';
import type { AccessPolicyService } from '@agentgate/server-access';
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import type { EnabledRegistryTool, RegistryMcpClient } from '@agentgate/server-registry';
import { McpToolRegistry } from './ports/mcp-tool-registry';
import { CallMcpToolUseCase } from './call-mcp-tool.use-case';

class TestMcpToolRegistry extends McpToolRegistry {
  readonly callTool = vi.fn(
    async (toolName: string, arguments_: Record<string, unknown>): Promise<CallToolResult> => ({
      content: [{ type: 'text', text: `${toolName}:${Object.keys(arguments_).length}` }],
    }),
  );
  readonly server = {
    id: 'server-1',
    name: 'Postgres',
    prefix: 'pgdemo',
    environment: 'development' as const,
    configuration: { transport: 'stdio' as const, command: 'node', args: [] },
    createdAt: new Date(0),
  };
  readonly tool: Tool & { enabled: boolean; riskLevel: 'LOW'; discoveredAt: Date } = {
    name: 'query',
    inputSchema: { type: 'object' },
    enabled: true,
    riskLevel: 'LOW',
    discoveredAt: new Date(0),
  };
  readonly entry: EnabledRegistryTool = { server: this.server, tool: this.tool };
  readonly upstream: RegistryMcpClient = {
    listTools: async (): Promise<{ tools: Tool[] }> => ({ tools: [] }),
    callTool: this.callTool,
    close: vi.fn(async () => undefined),
  };

  override async listEnabledTools(): Promise<EnabledRegistryTool[]> {
    return [this.entry];
  }

  override findEnabledTool = vi.fn(
    async (prefix: string, toolName: string): Promise<EnabledRegistryTool | undefined> => {
      return prefix === this.server.prefix && toolName === this.tool.name ? this.entry : undefined;
    },
  );

  override connect = vi.fn(async (serverId: string): Promise<RegistryMcpClient> => {
    if (serverId !== this.server.id) {
      throw new Error('Unknown server');
    }
    return this.upstream;
  });
}

class TestAuditWriter extends AuditWriter {
  readonly events: AuditEvent[] = [];

  async write(event: AuditEvent): Promise<void> {
    this.events.push(event);
  }
}

function allowPolicy(): AccessPolicyService {
  return {
    evaluate: vi.fn(async () => ({ effect: 'ALLOW' as const, reason: 'Allowed' })),
    isToolVisible: vi.fn(async () => true),
  } as unknown as AccessPolicyService;
}

function unusedApprovals(): ApprovalService {
  return {
    resolveToolCall: vi.fn(async () => {
      throw new Error('ApprovalService should not be called');
    }),
  } as unknown as ApprovalService;
}

describe('CallMcpToolUseCase', () => {
  it('resolves a prefixed enabled tool, forwards arguments, and records the successful audit event', async () => {
    const registry = new TestMcpToolRegistry();
    const auditWriter = new TestAuditWriter();
    const useCase = new CallMcpToolUseCase(registry, auditWriter, allowPolicy(), unusedApprovals());
    const arguments_ = { sql: 'SELECT 1' };

    const result = await useCase.execute({
      agentId: 'agent-1',
      tokenId: 'token-1',
      toolName: 'pgdemo__query',
      arguments: arguments_,
    });

    expect(result).toEqual({ content: [{ type: 'text', text: 'query:1' }] });
    expect(registry.findEnabledTool).toHaveBeenCalledWith('pgdemo', 'query');
    expect(registry.connect).toHaveBeenCalledWith('server-1');
    expect(registry.callTool).toHaveBeenCalledWith('query', arguments_);
    expect(registry.upstream.close).toHaveBeenCalledOnce();
    expect(auditWriter.events).toEqual([
      {
        agentId: 'agent-1',
        tokenId: 'token-1',
        serverPrefix: 'pgdemo',
        toolName: 'pgdemo__query',
        decision: 'allow',
        outcome: 'success',
        reason: 'Tool call succeeded',
        latencyMs: expect.any(Number),
      },
    ]);
  });

  it('denies an unauthorized call and audits the denial without connecting upstream', async () => {
    const registry = new TestMcpToolRegistry();
    const auditWriter = new TestAuditWriter();
    const accessPolicy = {
      evaluate: vi.fn(async () => ({ effect: 'DENY' as const, reason: 'Role cannot query prod' })),
      isToolVisible: vi.fn(async () => false),
    } as unknown as AccessPolicyService;
    const useCase = new CallMcpToolUseCase(registry, auditWriter, accessPolicy, unusedApprovals());

    const result = await useCase.execute({
      agentId: 'agent-1',
      tokenId: 'token-1',
      toolName: 'pgdemo__query',
      arguments: { sql: 'SELECT 1' },
    });

    expect(result).toEqual({
      content: [{ type: 'text', text: 'Denied by AgentGate: Role cannot query prod.' }],
      isError: true,
    });
    expect(registry.connect).not.toHaveBeenCalled();
    expect(auditWriter.events[0]).toMatchObject({
      agentId: 'agent-1',
      tokenId: 'token-1',
      serverPrefix: 'pgdemo',
      toolName: 'pgdemo__query',
      decision: 'deny',
      outcome: 'failure',
      reason: 'Role cannot query prod',
      latencyMs: expect.any(Number),
    });
  });

  it('creates a pending approval request and audits approval_required without connecting upstream', async () => {
    const registry = new TestMcpToolRegistry();
    const auditWriter = new TestAuditWriter();
    const accessPolicy = {
      evaluate: vi.fn(async () => ({
        effect: 'APPROVAL_REQUIRED' as const,
        approverRole: 'DBA',
        reason: 'Destructive SQL',
      })),
      isToolVisible: vi.fn(async () => true),
    } as unknown as AccessPolicyService;
    const approvals = {
      resolveToolCall: vi.fn(async () => ({
        status: 'PENDING' as const,
        request: {
          requestNumber: 17,
          approverRole: 'DBA',
          expiresAt: new Date('2026-12-27T12:30:00.000Z'),
        },
      })),
    } as unknown as ApprovalService;
    const useCase = new CallMcpToolUseCase(registry, auditWriter, accessPolicy, approvals);

    const result = await useCase.execute({
      agentId: 'agent-1',
      tokenId: 'token-1',
      toolName: 'pgdemo__query',
      arguments: { sql: 'DELETE FROM orders' },
    });

    expect(result).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: expect.stringContaining('#17 is pending for role DBA') }],
    });
    expect(registry.connect).not.toHaveBeenCalled();
    expect(auditWriter.events[0]).toMatchObject({
      decision: 'approval_required',
      outcome: 'pending',
      reason: 'Destructive SQL',
    });
  });

  it('denies a tool outside the enabled registry and audits the denial', async () => {
    const registry = new TestMcpToolRegistry();
    const auditWriter = new TestAuditWriter();
    const useCase = new CallMcpToolUseCase(registry, auditWriter, allowPolicy(), unusedApprovals());

    await expect(
      useCase.execute({
        agentId: 'agent-1',
        tokenId: 'token-1',
        toolName: 'other__query',
        arguments: {},
      }),
    ).rejects.toThrow('Unknown upstream tool');

    expect(registry.connect).not.toHaveBeenCalled();
    expect(auditWriter.events[0]).toMatchObject({
      toolName: 'other__query',
      decision: 'deny',
      outcome: 'failure',
      reason: 'Unknown upstream tool',
      latencyMs: expect.any(Number),
    });
  });

  it('records an upstream failure before rethrowing it', async () => {
    const registry = new TestMcpToolRegistry();
    const failure = new Error('upstream unavailable');
    registry.callTool.mockRejectedValue(failure);
    const auditWriter = new TestAuditWriter();
    const useCase = new CallMcpToolUseCase(registry, auditWriter, allowPolicy(), unusedApprovals());

    await expect(
      useCase.execute({
        agentId: 'agent-1',
        tokenId: 'token-1',
        toolName: 'pgdemo__query',
        arguments: {},
      }),
    ).rejects.toBe(failure);

    expect(auditWriter.events[0]).toMatchObject({
      decision: 'allow',
      outcome: 'failure',
      reason: 'Upstream tool call failed',
      latencyMs: expect.any(Number),
    });
  });

  it('preserves the original upstream error even when failure audit writing fails', async () => {
    const registry = new TestMcpToolRegistry();
    const upstreamFailure = new Error('upstream crashed');
    registry.callTool.mockRejectedValue(upstreamFailure);
    const auditWriter = new TestAuditWriter();
    vi.spyOn(auditWriter, 'write').mockRejectedValue(new Error('audit DB down'));
    const useCase = new CallMcpToolUseCase(registry, auditWriter, allowPolicy(), unusedApprovals());

    await expect(
      useCase.execute({
        agentId: 'agent-1',
        tokenId: 'token-1',
        toolName: 'pgdemo__query',
        arguments: {},
      }),
    ).rejects.toBe(upstreamFailure);
  });

  it('audits MCP tool errors as failures even when the upstream returns a response', async () => {
    const registry = new TestMcpToolRegistry();
    registry.callTool.mockResolvedValue({
      content: [{ type: 'text', text: 'query rejected' }],
      isError: true,
    });
    const auditWriter = new TestAuditWriter();
    const useCase = new CallMcpToolUseCase(registry, auditWriter, allowPolicy(), unusedApprovals());

    await useCase.execute({
      agentId: 'agent-1',
      tokenId: 'token-1',
      toolName: 'pgdemo__query',
      arguments: {},
    });

    expect(auditWriter.events[0]).toMatchObject({
      decision: 'allow',
      outcome: 'failure',
    });
  });
});
