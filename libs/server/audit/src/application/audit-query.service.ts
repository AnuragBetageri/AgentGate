import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import type { AuditRecord, AuditSearchFilters, DashboardStats } from './audit-event';
import { AuditQueryRepository } from './ports/audit-query.repository';

const cursorSchema = z.object({
  createdAt: z.string().datetime({ offset: true }),
  id: z.string().uuid(),
});

export interface AuditSearchInput {
  readonly userId?: string | undefined;
  readonly toolName?: string | undefined;
  readonly decision?: AuditSearchFilters['decision'] | undefined;
  readonly from?: Date | undefined;
  readonly to?: Date | undefined;
  readonly cursor?: string | undefined;
  readonly limit: number;
}

export interface AuditPage {
  readonly items: readonly AuditRecord[];
  readonly nextCursor: string | null;
}

export class AuditQueryService {
  constructor(private readonly repository: AuditQueryRepository) {}

  async search(input: AuditSearchInput): Promise<AuditPage> {
    const cursor = input.cursor === undefined ? undefined : decodeCursor(input.cursor);
    const records = await this.repository.search({
      ...(input.userId === undefined ? {} : { userId: input.userId }),
      ...(input.toolName === undefined ? {} : { toolName: input.toolName }),
      ...(input.decision === undefined ? {} : { decision: input.decision }),
      ...(input.from === undefined ? {} : { from: input.from }),
      ...(input.to === undefined ? {} : { to: input.to }),
      ...(cursor === undefined ? {} : { cursor }),
      limit: input.limit + 1,
    });
    const hasMore = records.length > input.limit;
    const items = hasMore ? records.slice(0, input.limit) : records;
    const last = items[items.length - 1];
    return {
      items,
      nextCursor: hasMore && last ? encodeCursor(last) : null,
    };
  }

  dashboard(): Promise<DashboardStats> {
    return this.repository.dashboard();
  }
}

function encodeCursor(record: AuditRecord): string {
  return Buffer.from(
    JSON.stringify({ createdAt: record.createdAt.toISOString(), id: record.id }),
  ).toString('base64url');
}

function decodeCursor(cursor: string): { readonly createdAt: Date; readonly id: string } {
  if (cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(cursor)) {
    throw new BadRequestException('Invalid audit cursor');
  }
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw new BadRequestException('Invalid audit cursor');
  }
  const parsed = cursorSchema.safeParse(value);
  if (!parsed.success) {
    throw new BadRequestException('Invalid audit cursor');
  }
  return { createdAt: new Date(parsed.data.createdAt), id: parsed.data.id };
}
