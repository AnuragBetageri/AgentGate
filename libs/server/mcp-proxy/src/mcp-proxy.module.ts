import { Module } from '@nestjs/common';
import { AuditModule, AuditWriter } from '@agentgate/server-audit';
import { AccessModule, AccessPolicyService } from '@agentgate/server-access';
import { AgentTokenAuthenticator, IdentityModule } from '@agentgate/server-identity';
import { loadEnvironment } from '@agentgate/server-platform';
import { McpGatewayController } from './interface/http/mcp-gateway.controller';
import { McpGatewayDependencies } from './interface/mcp-gateway.dependencies';
import { StdioMcpUpstreamClientFactory } from './infrastructure/stdio-mcp-upstream-client.factory';

function createGatewayDependencies(
  auditWriter: AuditWriter,
  authenticator: AgentTokenAuthenticator,
  accessPolicy: AccessPolicyService,
): McpGatewayDependencies {
  const environment = loadEnvironment();
  if (!environment.databaseUrl) {
    throw new Error('AG_DATABASE_URL is required for the MCP gateway');
  }

  const args = environment.demoMcpArgs ?? ['--import', 'tsx', 'apps/demo-mcp-postgres/src/main.ts'];

  return new McpGatewayDependencies(
    environment.demoMcpPrefix ?? 'pgdemo',
    new StdioMcpUpstreamClientFactory({
      command: environment.demoMcpCommand ?? process.execPath,
      args,
      cwd: process.cwd(),
      databaseUrl: environment.databaseUrl,
    }),
    auditWriter,
    authenticator,
    accessPolicy,
  );
}

@Module({
  imports: [AccessModule, AuditModule, IdentityModule],
  controllers: [McpGatewayController],
  providers: [
    {
      provide: McpGatewayDependencies,
      useFactory: createGatewayDependencies,
      inject: [AuditWriter, AgentTokenAuthenticator, AccessPolicyService],
    },
  ],
})
export class McpProxyModule {}
