import type { AuditWriter } from '@agentgate/server-audit';
import type { AccessPolicyService } from '@agentgate/server-access';
import type { AgentTokenAuthenticator } from '@agentgate/server-identity';
import type { McpUpstreamClientFactory } from '../application/ports/mcp-upstream-client';

export class McpGatewayDependencies {
  constructor(
    readonly serverPrefix: string,
    readonly upstreamFactory: McpUpstreamClientFactory,
    readonly auditWriter: AuditWriter,
    readonly authenticator: AgentTokenAuthenticator,
    readonly accessPolicy: AccessPolicyService,
  ) {}
}
