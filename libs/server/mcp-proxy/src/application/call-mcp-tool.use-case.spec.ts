import type { AuditEvent } from '@agentgate/server-audit';
import { AuditWriter } from '@agentgate/server-audit';
import type { AccessPolicyService } from '@agentgate/server-access';
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import { McpUpstreamClientFactory, type McpUpstreamClient } from './ports/mcp-upstream-client';
import { CallMcpToolUseCase } from './call-mcp-tool.use-case';

class TestUpstreamFactory extends McpUpstreamClientFactory {
  readonly callTool = vi.fn(
    async (toolName: string, arguments_: Record<string, unknown>): Promise<CallToolResult> => ({
      content: [{ type: 'text', text: `${toolName}:${Object.keys(arguments_).length}` }],
    }),
  );

  readonly upstream: McpUpstreamClient = {
    listTools: async (): Promise<{ tools: Tool[] }> => ({ tools: [] }),
    callTool: this.callTool,
    close: vi.fn(async () => undefined),
  };

  override connect = vi.fn(async (): Promise<McpUpstreamClient> => this.upstream);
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

describe('CallMcpToolUseCase', () => {
  it('resolves a prefixed tool, forwards arguments, and records the successful audit event', async () => {
    const upstreamFactory = new TestUpstreamFactory();
    const auditWriter = new TestAuditWriter();
    const useCase = new CallMcpToolUseCase('pgdemo', upstreamFactory, auditWriter, allowPolicy());
    const arguments_ = { sql: 'SELECT 1' };

    const result = await useCase.execute({
      agentId: 'agent-1',
      toolName: 'pgdemo__query',
      arguments: arguments_,
    });

    expect(result).toEqual({ content: [{ type: 'text', text: 'query:1' }] });
    expect(upstreamFactory.callTool).toHaveBeenCalledWith('query', arguments_);
    expect(upstreamFactory.upstream.close).toHaveBeenCalledOnce();
    expect(auditWriter.events).toEqual([
      {
        agentId: 'agent-1',
        serverPrefix: 'pgdemo',
        toolName: 'pgdemo__query',
        decision: 'allow',
        outcome: 'success',
      },
    ]);
  });

  it('denies an unauthorized call and audits the denial without connecting upstream', async () => {
    const upstreamFactory = new TestUpstreamFactory();
    const auditWriter = new TestAuditWriter();
    const accessPolicy = {
      evaluate: vi.fn(async () => ({ effect: 'DENY' as const, reason: 'Role cannot query prod' })),
      isToolVisible: vi.fn(async () => false),
    } as unknown as AccessPolicyService;
    const useCase = new CallMcpToolUseCase('pgdemo', upstreamFactory, auditWriter, accessPolicy);

    const result = await useCase.execute({
      agentId: 'agent-1',
      toolName: 'pgdemo__query',
      arguments: { sql: 'SELECT 1' },
    });

    expect(result).toEqual({
      content: [{ type: 'text', text: 'Denied by AgentGate: Role cannot query prod.' }],
      isError: true,
    });
    expect(upstreamFactory.connect).not.toHaveBeenCalled();
    expect(auditWriter.events).toEqual([
      {
        agentId: 'agent-1',
        serverPrefix: 'pgdemo',
        toolName: 'pgdemo__query',
        decision: 'deny',
        outcome: 'failure',
      },
    ]);
  });

  it('blocks calls requiring approval and audits the denial without connecting upstream', async () => {
    const upstreamFactory = new TestUpstreamFactory();
    const auditWriter = new TestAuditWriter();
    const accessPolicy = {
      evaluate: vi.fn(async () => ({
        effect: 'APPROVAL_REQUIRED' as const,
        approverRole: 'DBA',
        reason: 'Destructive SQL',
      })),
      isToolVisible: vi.fn(async () => true),
    } as unknown as AccessPolicyService;
    const useCase = new CallMcpToolUseCase('pgdemo', upstreamFactory, auditWriter, accessPolicy);

    const result = await useCase.execute({
      agentId: 'agent-1',
      toolName: 'pgdemo__query',
      arguments: { sql: 'DELETE FROM orders' },
    });

    expect(result).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: expect.stringContaining('Approval required from DBA') }],
    });
    expect(upstreamFactory.connect).not.toHaveBeenCalled();
    expect(auditWriter.events[0]).toMatchObject({ decision: 'deny', outcome: 'failure' });
  });

  it('denies a tool outside the configured upstream and audits the denial', async () => {
    const upstreamFactory = new TestUpstreamFactory();
    const auditWriter = new TestAuditWriter();
    const useCase = new CallMcpToolUseCase('pgdemo', upstreamFactory, auditWriter, allowPolicy());

    await expect(
      useCase.execute({
        agentId: 'agent-1',
        toolName: 'other__query',
        arguments: {},
      }),
    ).rejects.toThrow('Unknown upstream tool');

    expect(upstreamFactory.connect).not.toHaveBeenCalled();
    expect(auditWriter.events[0]).toMatchObject({
      toolName: 'other__query',
      decision: 'deny',
      outcome: 'failure',
    });
  });

  it('records an upstream failure before rethrowing it', async () => {
    const upstreamFactory = new TestUpstreamFactory();
    const failure = new Error('upstream unavailable');
    upstreamFactory.callTool.mockRejectedValue(failure);
    const auditWriter = new TestAuditWriter();
    const useCase = new CallMcpToolUseCase('pgdemo', upstreamFactory, auditWriter, allowPolicy());

    await expect(
      useCase.execute({
        agentId: 'agent-1',
        toolName: 'pgdemo__query',
        arguments: {},
      }),
    ).rejects.toBe(failure);

    expect(auditWriter.events[0]).toMatchObject({
      decision: 'allow',
      outcome: 'failure',
    });
  });

  it('preserves the original upstream error even when failure audit writing fails', async () => {
    const upstreamFactory = new TestUpstreamFactory();
    const upstreamFailure = new Error('upstream crashed');
    upstreamFactory.callTool.mockRejectedValue(upstreamFailure);
    const auditWriter = new TestAuditWriter();
    vi.spyOn(auditWriter, 'write').mockRejectedValue(new Error('audit DB down'));
    const useCase = new CallMcpToolUseCase('pgdemo', upstreamFactory, auditWriter, allowPolicy());

    await expect(
      useCase.execute({
        agentId: 'agent-1',
        toolName: 'pgdemo__query',
        arguments: {},
      }),
    ).rejects.toBe(upstreamFailure);
  });

  it('audits MCP tool errors as failures even when the upstream returns a response', async () => {
    const upstreamFactory = new TestUpstreamFactory();
    upstreamFactory.callTool.mockResolvedValue({
      content: [{ type: 'text', text: 'query rejected' }],
      isError: true,
    });
    const auditWriter = new TestAuditWriter();
    const useCase = new CallMcpToolUseCase('pgdemo', upstreamFactory, auditWriter, allowPolicy());

    await useCase.execute({
      agentId: 'agent-1',
      toolName: 'pgdemo__query',
      arguments: {},
    });

    expect(auditWriter.events[0]).toMatchObject({
      decision: 'allow',
      outcome: 'failure',
    });
  });
});
