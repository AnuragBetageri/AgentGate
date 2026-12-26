import { ChangeDetectorRef, Component, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { errorMessage, ConsoleApi } from '../../core/console-api';

interface Activity {
  readonly id: string;
  readonly userId: string;
  readonly toolName: string;
  readonly decision: string;
  readonly outcome: string;
  readonly reason: string;
  readonly latencyMs: number;
  readonly createdAt: string;
}

interface DashboardStats {
  readonly callsToday: number;
  readonly denialsToday: number;
  readonly pendingApprovals: number;
  readonly activeUsers: number;
  readonly topTools: readonly { readonly toolName: string; readonly calls: number }[];
  readonly recentActivity: readonly Activity[];
}

@Component({
  selector: 'app-dashboard',
  imports: [DatePipe],
  templateUrl: './dashboard.html',
})
export class Dashboard {
  private readonly api = inject(ConsoleApi);
  private readonly changeDetector = inject(ChangeDetectorRef);
  stats: DashboardStats | null = null;
  error = '';
  loading = true;

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading = true;
    this.error = '';
    try {
      this.stats = await this.api.get<DashboardStats>('/dashboard');
    } catch (error) {
      this.error = errorMessage(error);
    } finally {
      this.loading = false;
      this.changeDetector.markForCheck();
    }
  }
}
