export interface AuditEvent {
  readonly agentId: string;
  readonly tokenId: string;
  readonly serverPrefix: string;
  readonly toolName: string;
  readonly decision: 'allow' | 'deny' | 'approval_required';
  readonly outcome: 'success' | 'failure' | 'pending';
  readonly reason: string;
  readonly latencyMs: number;
}

export interface AuditRecord {
  readonly id: string;
  readonly userId: string;
  readonly tokenId: string | null;
  readonly serverPrefix: string;
  readonly toolName: string;
  readonly decision: AuditEvent['decision'];
  readonly outcome: AuditEvent['outcome'];
  readonly reason: string;
  readonly latencyMs: number;
  readonly createdAt: Date;
}

export interface AuditSearchFilters {
  readonly userId?: string;
  readonly toolName?: string;
  readonly decision?: AuditEvent['decision'];
  readonly from?: Date;
  readonly to?: Date;
  readonly cursor?: {
    readonly createdAt: Date;
    readonly id: string;
  };
  readonly limit: number;
}

export interface DashboardStats {
  readonly callsToday: number;
  readonly denialsToday: number;
  readonly pendingApprovals: number;
  readonly activeUsers: number;
  readonly topTools: readonly { readonly toolName: string; readonly calls: number }[];
  readonly recentActivity: readonly AuditRecord[];
}
