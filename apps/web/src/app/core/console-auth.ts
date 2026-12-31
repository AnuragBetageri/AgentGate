import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type ConsoleRole = 'admin' | 'approver' | 'member';

export interface ConsoleUser {
  readonly id: string;
  readonly email: string;
  readonly consoleRole: ConsoleRole;
  readonly isActive: boolean;
  readonly mustChangePassword: boolean;
  readonly createdAt: string;
}

interface LoginResponse {
  readonly accessToken: string;
  readonly user: ConsoleUser;
}

const TOKEN_KEY = 'agentgate.console.token';

@Injectable({ providedIn: 'root' })
export class ConsoleAuth {
  private readonly http = inject(HttpClient);
  private readonly userState = signal<ConsoleUser | null>(null);
  readonly user = this.userState.asReadonly();
  readonly isAdmin = computed(() => this.userState()?.consoleRole === 'admin');
  private restoration: Promise<boolean> | null = null;

  // Concurrent callers (e.g. several route guards) share one in-flight restoration.
  restore(): Promise<boolean> {
    this.restoration ??= this.loadSession().catch((error: unknown) => {
      this.restoration = null;
      throw error;
    });
    return this.restoration;
  }

  private async loadSession(): Promise<boolean> {
    if (!this.token()) {
      return false;
    }
    try {
      this.userState.set(await firstValueFrom(this.http.get<ConsoleUser>('/api/v1/auth/me')));
      return true;
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 401) {
        this.clear();
        return false;
      }
      throw error;
    }
  }

  async login(email: string, password: string): Promise<ConsoleUser> {
    const response = await firstValueFrom(
      this.http.post<LoginResponse>('/api/v1/auth/login', { email, password }),
    );
    this.storeToken(response.accessToken);
    this.userState.set(response.user);
    this.restoration = Promise.resolve(true);
    return response.user;
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await firstValueFrom(
      this.http.post<void>('/api/v1/auth/change-password', { currentPassword, newPassword }),
    );
    this.userState.update((user) =>
      user === null ? null : { ...user, mustChangePassword: false },
    );
  }

  async logout(): Promise<void> {
    try {
      if (this.token()) {
        await firstValueFrom(this.http.post<void>('/api/v1/auth/logout', {}));
      }
    } finally {
      this.clear();
    }
  }

  token(): string | null {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(TOKEN_KEY);
  }

  private storeToken(token: string): void {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(TOKEN_KEY, token);
    }
  }

  private clear(): void {
    this.userState.set(null);
    this.restoration = null;
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(TOKEN_KEY);
    }
  }
}
