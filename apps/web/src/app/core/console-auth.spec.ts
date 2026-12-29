import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  provideRouter,
  type ActivatedRouteSnapshot,
  type RouterStateSnapshot,
} from '@angular/router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConsoleApi } from './console-api';
import { ConsoleAuth, ConsoleUser } from './console-auth';
import { consoleAuthInterceptor } from './console-auth-interceptor';
import { adminGuard, authGuard, passwordChangedGuard } from './route-guards';

const user: ConsoleUser = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'member@agentgate.test',
  consoleRole: 'member',
  isActive: true,
  mustChangePassword: false,
  createdAt: '2026-01-01T00:00:00.000Z',
};

describe('ConsoleAuth', () => {
  let auth: ConsoleAuth;
  let api: ConsoleApi;
  let http: HttpTestingController;

  beforeEach(() => {
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([consoleAuthInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    });
    auth = TestBed.inject(ConsoleAuth);
    api = TestBed.inject(ConsoleApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('stores the console session for the browser tab and sends it with API requests', async () => {
    const login = auth.login(user.email, 'temporary-password');
    const loginRequest = http.expectOne('/api/v1/auth/login');
    expect(loginRequest.request.method).toBe('POST');
    loginRequest.flush({ accessToken: 'console-session-token', user });
    await login;

    expect(auth.user()).toEqual(user);
    expect(sessionStorage.getItem('agentgate.console.token')).toBe('console-session-token');

    const dashboard = api.get('/dashboard');
    const dashboardRequest = http.expectOne('/api/v1/dashboard');
    expect(dashboardRequest.request.headers.get('Authorization')).toBe(
      'Bearer console-session-token',
    );
    dashboardRequest.flush({});
    await dashboard;
  });

  it('restores a valid browser session and clears an expired one', async () => {
    sessionStorage.setItem('agentgate.console.token', 'expired-session-token');
    const restore = auth.restore();
    const request = http.expectOne('/api/v1/auth/me');
    expect(request.request.headers.get('Authorization')).toBe('Bearer expired-session-token');
    request.flush({}, { status: 401, statusText: 'Unauthorized' });

    await expect(restore).resolves.toBe(false);
    expect(sessionStorage.getItem('agentgate.console.token')).toBeNull();
    expect(auth.user()).toBeNull();
  });

  it('lets admin route guards wait for a refreshed session instead of redirecting', async () => {
    sessionStorage.setItem('agentgate.console.token', 'admin-session-token');
    const route = {} as ActivatedRouteSnapshot;
    const state = {} as RouterStateSnapshot;
    const results = TestBed.runInInjectionContext(() =>
      Promise.all(
        [authGuard, passwordChangedGuard, adminGuard].map((guard) => guard(route, state)),
      ),
    );

    http.expectOne('/api/v1/auth/me').flush({ ...user, consoleRole: 'admin' });

    await expect(results).resolves.toEqual([true, true, true]);
  });
});
