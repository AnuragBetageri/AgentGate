import { DatePipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { FormField, form, max, maxLength, min, required, submit } from '@angular/forms/signals';
import { ConsoleApi, errorMessage } from '../../core/console-api';
import { FilterListPipe, listFilterThreshold } from '../../core/filter-list.pipe';

interface AccessRequest {
  readonly id: string;
  readonly role: string;
  readonly team: string | null;
  readonly reason: string;
  readonly minutes: number;
  readonly requesterEmail: string;
  readonly expiresAt: string | null;
  readonly status: 'PENDING' | 'APPROVE' | 'DENY' | 'EXPIRED';
  readonly canDecide: boolean;
}

interface TemporaryAccessData {
  readonly teams: readonly { id: string; name: string }[];
  readonly roles: readonly { key: string; name: string }[];
  readonly requests: readonly AccessRequest[];
}

@Component({
  selector: 'app-temporary-access',
  imports: [DatePipe, FilterListPipe, FormField],
  templateUrl: './temporary-access.html',
})
export class TemporaryAccess {
  private readonly api = inject(ConsoleApi);
  private readonly model = signal({ role: '', teamId: '', minutes: 60, reason: '' });
  protected readonly requestForm = form(this.model, (field) => {
    required(field.role);
    required(field.reason);
    maxLength(field.reason, 500);
    required(field.minutes);
    min(field.minutes, 15);
    max(field.minutes, 480);
  });
  protected readonly data = signal<TemporaryAccessData | null>(null);
  protected readonly requestFilter = signal('');
  protected readonly filterThreshold = listFilterThreshold;
  protected readonly requestText = (request: AccessRequest) =>
    [
      request.requesterEmail,
      request.role,
      request.team ?? 'global',
      request.reason,
      request.status,
    ].join(' ');
  protected readonly loading = signal(false);
  protected readonly deciding = signal('');
  protected readonly error = signal('');
  protected readonly message = signal('');

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.error.set('');
    this.loading.set(true);
    try {
      this.data.set(await this.api.get<TemporaryAccessData>('/access/temporary'));
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  protected requestAccess(): void {
    void submit(this.requestForm, async () => {
      this.message.set('');
      this.error.set('');
      const input = this.model();
      try {
        await this.api.post('/access/temporary', { ...input, teamId: input.teamId || null });
        this.requestForm().reset({ role: '', teamId: '', minutes: 60, reason: '' });
        this.message.set('Temporary access requested.');
        await this.load();
      } catch (error) {
        this.error.set(errorMessage(error));
      }
    });
  }

  protected async decide(id: string, decision: 'APPROVE' | 'DENY'): Promise<void> {
    this.deciding.set(id);
    this.message.set('');
    this.error.set('');
    try {
      await this.api.post(`/access/temporary/${id}/decision`, { decision });
      this.message.set(decision === 'APPROVE' ? 'Access approved.' : 'Access denied.');
      await this.load();
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.deciding.set('');
    }
  }
}
