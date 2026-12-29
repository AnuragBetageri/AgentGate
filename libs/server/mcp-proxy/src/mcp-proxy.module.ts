import { Module } from '@nestjs/common';
import { ApprovalModule, ApprovalService } from '@agentgate/server-approval';
import { AuditModule, AuditWriter } from '@agentgate/server-audit';
import { AccessModule, AccessPolicyService } from '@agentgate/server-access';
import { DATABASE_CLIENT, DatabaseModule, type DatabaseClient } from '@agentgate/server-db';
import { AgentTokenAuthenticator, IdentityModule } from '@agentgate/server-identity';
import { loadEnvironment } from '@agentgate/server-platform';
import { RegistryModule, ServerRegistryService } from '@agentgate/server-registry';
import { McpGatewayController } from './interface/http/mcp-gateway.controller';
import { McpGatewayDependencies } from './interface/mcp-gateway.dependencies';
import { ServerRegistryGatewayAdapter } from './infrastructure/server-registry.gateway-adapter';
import { PostgresGatewayRateLimit } from './infrastructure/postgres-gateway-rate-limit';
import { McpSessionStore } from './infrastructure/mcp-session-store';
import { PostgresToolListChangeListener } from './infrastructure/postgres-tool-list-change-listener';

function createGatewayDependencies(
  auditWriter: AuditWriter,
  authenticator: AgentTokenAuthenticator,
  accessPolicy: AccessPolicyService,
  serverRegistry: ServerRegistryService,
  approvals: ApprovalService,
  database: DatabaseClient,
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
    new PostgresGatewayRateLimit(database.pool),
  );
}

@Module({
  imports: [
    AccessModule,
    ApprovalModule,
    AuditModule,
    DatabaseModule,
    IdentityModule,
    RegistryModule,
  ],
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
        DATABASE_CLIENT,
      ],
    },
    {
      provide: McpSessionStore,
      useFactory: (dependencies: McpGatewayDependencies) => new McpSessionStore(dependencies),
      inject: [McpGatewayDependencies],
    },
    {
      provide: PostgresToolListChangeListener,
      useFactory: (database: DatabaseClient, sessions: McpSessionStore) =>
        new PostgresToolListChangeListener(database.pool, () => sessions.refresh()),
      inject: [DATABASE_CLIENT, McpSessionStore],
    },
  ],
})
export class McpProxyModule {}
