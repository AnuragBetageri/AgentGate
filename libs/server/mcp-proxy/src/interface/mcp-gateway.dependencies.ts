import type { AuditWriter } from '@agentgate/server-audit';
import type { ApprovalService } from '@agentgate/server-approval';
import type { AccessPolicyService } from '@agentgate/server-access';
import type { AgentTokenAuthenticator } from '@agentgate/server-identity';
import type { McpToolRegistry } from '../application/ports/mcp-tool-registry';
import type { PostgresGatewayRateLimit } from '../infrastructure/postgres-gateway-rate-limit';

export class McpGatewayDependencies {
  constructor(
    readonly registry: McpToolRegistry,
    readonly auditWriter: AuditWriter,
    readonly authenticator: AgentTokenAuthenticator,
    readonly accessPolicy: AccessPolicyService,
    readonly approvals: ApprovalService,
    readonly rateLimit: PostgresGatewayRateLimit,
  ) {}
}
