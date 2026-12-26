import { ChangeDetectorRef, Component, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpParams } from '@angular/common/http';
import { ConsoleApi, errorMessage } from '../../core/console-api';

@Component({
  selector: 'app-audit',
  imports: [DatePipe, FormsModule],
  templateUrl: './audit.html',
})
export class Audit {
  private readonly api = inject(ConsoleApi);
  private readonly changeDetector = inject(ChangeDetectorRef);
  page: AuditPage | null = null;
  userId = '';
  toolName = '';
  decision = '';
  from = '';
  to = '';
  error = '';
  loading = false;

  constructor() {
    void this.search();
  }

  async search(cursor?: string): Promise<void> {
    this.error = '';
    this.loading = true;
    try {
      let params = new HttpParams().set('limit', '50');
      if (this.userId.trim()) params = params.set('userId', this.userId.trim());
      if (this.toolName.trim()) params = params.set('toolName', this.toolName.trim());
      if (this.decision) params = params.set('decision', this.decision);
      if (this.from) params = params.set('from', new Date(this.from).toISOString());
      if (this.to) params = params.set('to', new Date(this.to).toISOString());
      if (cursor) params = params.set('cursor', cursor);
      this.page = await this.api.get<AuditPage>('/audit', params);
    } catch (error) {
      this.error = errorMessage(error);
      this.page = null;
    } finally {
      this.loading = false;
      this.changeDetector.markForCheck();
    }
  }
}

interface AuditPage {
  readonly items: readonly AuditRecord[];
  readonly nextCursor: string | null;
}

interface AuditRecord {
  readonly id: string;
  readonly userId: string;
  readonly tokenId: string | null;
  readonly serverPrefix: string;
  readonly toolName: string;
  readonly decision: string;
  readonly outcome: string;
  readonly reason: string;
  readonly latencyMs: number;
  readonly createdAt: string;
}
