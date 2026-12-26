import { ChangeDetectorRef, Component, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ConsoleApi, errorMessage } from '../../core/console-api';

@Component({
  selector: 'app-approvals',
  imports: [DatePipe, FormsModule],
  templateUrl: './approvals.html',
})
export class Approvals {
  private readonly api = inject(ConsoleApi);
  private readonly changeDetector = inject(ChangeDetectorRef);
  requests: PendingApproval[] = [];
  comments: Record<string, string> = {};
  error = '';
  message = '';
  loading = true;

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.error = '';
    this.loading = true;
    try {
      this.requests = await this.api.get<PendingApproval[]>('/approvals');
    } catch (error) {
      this.error = errorMessage(error);
    } finally {
      this.loading = false;
      this.changeDetector.markForCheck();
    }
  }

  async decide(requestNumber: string, decision: 'APPROVE' | 'DENY'): Promise<void> {
    this.error = '';
    this.message = '';
    try {
      await this.api.post(`/approvals/${requestNumber}/decision`, {
        decision,
        comment: this.comments[requestNumber] ?? '',
      });
      this.message = `Request #${requestNumber} was ${decision === 'APPROVE' ? 'approved' : 'denied'}.`;
      await this.load();
    } catch (error) {
      this.error = errorMessage(error);
      this.changeDetector.markForCheck();
    }
  }
}

interface PendingApproval {
  readonly requestNumber: string;
  readonly requesterEmail: string;
  readonly toolName: string;
  readonly approverRole: string;
  readonly createdAt: string;
  readonly expiresAt: string;
}
