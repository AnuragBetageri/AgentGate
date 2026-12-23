import { Controller, Delete, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createMcpGatewayServer } from '../../infrastructure/mcp-gateway-server';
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
  ) {}

  @Post('mcp')
  @HttpCode(200)
  async handle(@Req() request: McpRequest, @Res() response: McpResponse): Promise<void> {
    const agent = await this.dependencies.authenticator.authenticate(request.headers.authorization);
    if (!agent) {
      response.setHeader('www-authenticate', 'Bearer');
      response.status(401).json({ statusCode: 401, message: 'Unauthorized' });
      return;
    }

    const server = createMcpGatewayServer(
      agent.agentId,
      agent.tokenId,
      this.dependencies.registry,
      this.dependencies.auditWriter,
      this.dependencies.accessPolicy,
      this.dependencies.approvals,
    );
    const transport = new StreamableHTTPServerTransport();

    try {
      await server.connect(transport);
      await transport.handleRequest(request, response, request.body);
    } finally {
      await server.close();
    }
  }

  @Get('mcp')
  notAllowedGet(@Res() response: McpResponse): void {
    this.sendMethodNotAllowed(response);
  }

  @Delete('mcp')
  notAllowedDelete(@Res() response: McpResponse): void {
    this.sendMethodNotAllowed(response);
  }

  private sendMethodNotAllowed(response: McpResponse): void {
    response.setHeader('allow', 'POST');
    response.status(405).end();
  }
}
