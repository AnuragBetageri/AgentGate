import { Controller, Delete, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import type { AuthenticatedAgent } from '@agentgate/server-identity';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { McpSessionStore, type McpSession } from '../../infrastructure/mcp-session-store';
import { McpGatewayDependencies } from '../mcp-gateway.dependencies';

interface McpRequest extends IncomingMessage {
  readonly body: unknown;
}

interface McpResponse extends ServerResponse {
  json(body: unknown): this;
  status(code: number): this;
}

@Controller()
export class McpGatewayController {
  constructor(
    @Inject(McpGatewayDependencies)
    private readonly dependencies: McpGatewayDependencies,
    @Inject(McpSessionStore)
    private readonly sessions: McpSessionStore,
  ) {}

  @Post('mcp')
  @HttpCode(200)
  async handle(@Req() request: McpRequest, @Res() response: McpResponse): Promise<void> {
    const agent = await this.admit(request, response);
    if (!agent) {
      return;
    }

    if (sessionIdOf(request) === undefined) {
      if (!isInitialization(request.body)) {
        sendJsonRpcError(response, 400, -32000, 'Bad Request: Mcp-Session-Id header is required');
        return;
      }
      const session = await this.sessions.open(agent);
      try {
        await session.transport.handleRequest(request, response, request.body);
      } finally {
        if (session.transport.sessionId === undefined) {
          await this.sessions.close(session);
        }
      }
      return;
    }

    const session = this.findSession(request, response, agent);
    if (session) {
      await session.transport.handleRequest(request, response, request.body);
    }
  }

  @Get('mcp')
  async openStream(@Req() request: McpRequest, @Res() response: McpResponse): Promise<void> {
    const agent = await this.admit(request, response);
    const session = agent && this.findSession(request, response, agent);
    if (!session) {
      return;
    }
    session.openStreams += 1;
    response.once('close', () => {
      session.openStreams -= 1;
      session.lastActivity = Date.now();
    });
    await session.transport.handleRequest(request, response);
  }

  @Delete('mcp')
  async closeSession(@Req() request: McpRequest, @Res() response: McpResponse): Promise<void> {
    const agent = await this.authenticate(request, response);
    const session = agent && this.findSession(request, response, agent);
    if (!session) {
      return;
    }
    await session.transport.handleRequest(request, response);
    await this.sessions.close(session);
  }

  private async authenticate(
    request: McpRequest,
    response: McpResponse,
  ): Promise<AuthenticatedAgent | undefined> {
    const agent = await this.dependencies.authenticator.authenticate(request.headers.authorization);
    if (!agent) {
      response.setHeader('www-authenticate', 'Bearer');
      response.status(401).json({ statusCode: 401, message: 'Unauthorized' });
    }
    return agent;
  }

  private async admit(
    request: McpRequest,
    response: McpResponse,
  ): Promise<AuthenticatedAgent | undefined> {
    const agent = await this.authenticate(request, response);
    if (!agent) {
      return undefined;
    }
    if (!(await this.dependencies.rateLimit.consume(agent.agentId))) {
      await this.dependencies.auditWriter.write({
        agentId: agent.agentId,
        tokenId: agent.tokenId,
        serverPrefix: 'gateway',
        toolName: 'mcp',
        decision: 'deny',
        outcome: 'failure',
        reason: 'rate_limited',
        latencyMs: 0,
      });
      response.setHeader('retry-after', '60');
      response.status(429).json({ statusCode: 429, message: 'MCP request rate limit exceeded' });
      return undefined;
    }
    return agent;
  }

  private findSession(
    request: McpRequest,
    response: McpResponse,
    agent: AuthenticatedAgent,
  ): McpSession | undefined {
    const sessionId = sessionIdOf(request);
    if (sessionId === undefined) {
      sendJsonRpcError(response, 400, -32000, 'Bad Request: Mcp-Session-Id header is required');
      return undefined;
    }
    // Unknown sessions and sessions owned by another token look the same, so IDs cannot be probed.
    const session = this.sessions.find(sessionId, agent);
    if (!session) {
      sendJsonRpcError(response, 404, -32001, 'Session not found');
    }
    return session;
  }
}

function sessionIdOf(request: McpRequest): string | undefined {
  const value = request.headers['mcp-session-id'];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function isInitialization(body: unknown): boolean {
  return Array.isArray(body) ? body.some(isInitializeRequest) : isInitializeRequest(body);
}

function sendJsonRpcError(
  response: McpResponse,
  status: number,
  code: number,
  message: string,
): void {
  response.status(status).json({ jsonrpc: '2.0', error: { code, message }, id: null });
}
