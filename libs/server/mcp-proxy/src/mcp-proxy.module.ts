import { Module } from '@nestjs/common';
import { ApprovalModule, ApprovalService } from '@agentgate/server-approval';
import { AuditModule, AuditWriter } from '@agentgate/server-audit';
import { AccessModule, AccessPolicyService } from '@agentgate/server-access';
import { AgentTokenAuthenticator, IdentityModule } from '@agentgate/server-identity';
import { loadEnvironment } from '@agentgate/server-platform';
import { RegistryModule, ServerRegistryService } from '@agentgate/server-registry';
import { McpGatewayController } from './interface/http/mcp-gateway.controller';
import { McpGatewayDependencies } from './interface/mcp-gateway.dependencies';
import { ServerRegistryGatewayAdapter } from './infrastructure/server-registry.gateway-adapter';

function createGatewayDependencies(
  auditWriter: AuditWriter,
  authenticator: AgentTokenAuthenticator,
  accessPolicy: AccessPolicyService,
  serverRegistry: ServerRegistryService,
  approvals: ApprovalService,
): McpGatewayDependencies {
  if (!loadEnvironment().databaseUrl) {
    throw new Error('AG_DATABASE_URL is required for the MCP gateway');
  }
  return new McpGatewayDependencies(
    new ServerRegistryGatewayAdapter(serverRegistry),
    auditWriter,
    authenticator,
    accessPolicy,
    approvals,
  );
}

@Module({
  imports: [AccessModule, ApprovalModule, AuditModule, IdentityModule, RegistryModule],
  controllers: [McpGatewayController],
  providers: [
    {
      provide: McpGatewayDependencies,
      useFactory: createGatewayDependencies,
      inject: [
        AuditWriter,
        AgentTokenAuthenticator,
        AccessPolicyService,
        ServerRegistryService,
        ApprovalService,
      ],
    },
  ],
})
export class McpProxyModule {}
