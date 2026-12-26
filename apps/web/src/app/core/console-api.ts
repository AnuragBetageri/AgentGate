import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

const CONSOLE_API_ROOT = '/api/v1';

@Injectable({ providedIn: 'root' })
export class ConsoleApi {
  private readonly http = inject(HttpClient);

  get<T>(path: string, params?: HttpParams): Promise<T> {
    return firstValueFrom(
      params === undefined
        ? this.http.get<T>(`${CONSOLE_API_ROOT}${path}`)
        : this.http.get<T>(`${CONSOLE_API_ROOT}${path}`, { params }),
    );
  }

  post<T>(path: string, body: unknown): Promise<T> {
    return firstValueFrom(this.http.post<T>(`${CONSOLE_API_ROOT}${path}`, body));
  }

  put<T>(path: string, body: unknown): Promise<T> {
    return firstValueFrom(this.http.put<T>(`${CONSOLE_API_ROOT}${path}`, body));
  }

  patch<T>(path: string, body: unknown): Promise<T> {
    return firstValueFrom(this.http.patch<T>(`${CONSOLE_API_ROOT}${path}`, body));
  }

  delete<T = void>(path: string): Promise<T> {
    return firstValueFrom(this.http.delete<T>(`${CONSOLE_API_ROOT}${path}`));
  }
}

export function errorMessage(error: unknown): string {
  if (
    typeof error === 'object' &&
    error !== null &&
    'error' in error &&
    typeof error.error === 'object' &&
    error.error !== null &&
    'message' in error.error &&
    typeof error.error.message === 'string'
  ) {
    return error.error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return 'The request could not be completed. Please try again.';
}
