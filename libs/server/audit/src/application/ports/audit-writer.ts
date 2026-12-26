import type { AuditEvent } from '../audit-event';

export abstract class AuditWriter {
  abstract write(event: AuditEvent): Promise<void>;
}
