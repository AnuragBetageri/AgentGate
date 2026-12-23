import type { AuditRecord, AuditSearchFilters, DashboardStats } from '../audit-event';

export abstract class AuditQueryRepository {
  abstract search(filters: AuditSearchFilters): Promise<AuditRecord[]>;
  abstract dashboard(): Promise<DashboardStats>;
}
