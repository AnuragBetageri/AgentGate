import { BadRequestException } from '@nestjs/common';
import type { AuditRecord } from './audit-event';
import { AuditQueryService } from './audit-query.service';
import { AuditQueryRepository } from './ports/audit-query.repository';

class TestAuditQueryRepository extends AuditQueryRepository {
  records: AuditRecord[] = [];
  readonly search = vi.fn(async () => this.records);

  override async dashboard() {
    return {
      callsToday: 0,
      denialsToday: 0,
      pendingApprovals: 0,
      activeUsers: 0,
      topTools: [],
      recentActivity: [],
    };
  }
}

describe('AuditQueryService', () => {
  it('creates a keyset cursor and decodes it for the next page', async () => {
    const repository = new TestAuditQueryRepository();
    const first = makeRecord('00000000-0000-4000-8000-000000000001', '2026-12-23T09:00:00Z');
    const second = makeRecord('00000000-0000-4000-8000-000000000002', '2026-12-23T08:00:00Z');
    repository.records = [first, second];
    const service = new AuditQueryService(repository);

    const page = await service.search({ limit: 1 });
    expect(page.items).toEqual([first]);
    expect(page.nextCursor).toBeTruthy();

    repository.records = [second];
    if (!page.nextCursor) {
      throw new Error('Expected the first page to include a cursor');
    }
    await service.search({ limit: 1, cursor: page.nextCursor });
    expect(repository.search).toHaveBeenLastCalledWith({
      cursor: { createdAt: first.createdAt, id: first.id },
      limit: 2,
    });
  });

  it.each(['not-a-cursor', '%%%'])('rejects malformed cursors (%s)', async (cursor) => {
    const service = new AuditQueryService(new TestAuditQueryRepository());
    await expect(service.search({ limit: 10, cursor })).rejects.toBeInstanceOf(BadRequestException);
  });
});

function makeRecord(id: string, createdAt: string): AuditRecord {
  return {
    id,
    userId: '00000000-0000-4000-8000-000000000010',
    tokenId: null,
    serverPrefix: 'pgdemo',
    toolName: 'pgdemo__query',
    decision: 'allow',
    outcome: 'success',
    reason: 'Tool call succeeded',
    latencyMs: 10,
    createdAt: new Date(createdAt),
  };
}
