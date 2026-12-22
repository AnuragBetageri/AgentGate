export interface AuditEvent {
  readonly agentId: string;
  readonly serverPrefix: string;
  readonly toolName: string;
  readonly decision: 'allow' | 'deny';
  readonly outcome: 'success' | 'failure';
}
