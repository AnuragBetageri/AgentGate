import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Type } from '@angular/core';
import { vi } from 'vitest';
import { ConsoleAuth } from '../core/console-auth';
import { ConsoleApi } from '../core/console-api';
import { Approvals } from './approvals/approvals';
import { Audit } from './audit/audit';
import { ChangePassword } from './change-password/change-password';
import { Dashboard } from './dashboard/dashboard';
import { Login } from './login/login';
import { MyAccess } from './my-access/my-access';
import { Roles } from './roles/roles';
import { Servers } from './servers/servers';
import { Users } from './users/users';

const userId = '00000000-0000-4000-8000-000000000001';

describe('console screens', () => {
  const api = {
    get: vi.fn((path: string) => Promise.resolve(responseFor(path))),
    post: vi.fn(() => Promise.resolve({})),
    put: vi.fn(() => Promise.resolve({})),
    patch: vi.fn(() => Promise.resolve({})),
    delete: vi.fn(() => Promise.resolve()),
  };
  const auth = {
    user: () => ({
      id: userId,
      email: 'admin@agentgate.test',
      consoleRole: 'admin' as const,
      isActive: true,
      mustChangePassword: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    }),
    login: vi.fn(async () => ({
      id: userId,
      email: 'admin@agentgate.test',
      consoleRole: 'admin' as const,
      isActive: true,
      mustChangePassword: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    })),
    changePassword: vi.fn(async () => undefined),
    logout: vi.fn(async () => undefined),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    await TestBed.configureTestingModule({
      imports: [
        Approvals,
        Audit,
        ChangePassword,
        Dashboard,
        Login,
        MyAccess,
        Roles,
        Servers,
        Users,
      ],
      providers: [
        provideRouter([]),
        { provide: ConsoleApi, useValue: api },
        { provide: ConsoleAuth, useValue: auth },
      ],
    }).compileComponents();
  });

  it.each([
    ['sign in', Login, 'Welcome back'],
    ['change password', ChangePassword, 'Set a new password'],
    ['dashboard', Dashboard, 'Dashboard'],
    ['my access', MyAccess, 'My access'],
    ['approvals', Approvals, 'Approvals inbox'],
    ['servers', Servers, 'Servers & tools'],
    ['roles', Roles, 'Roles & policies'],
    ['users', Users, 'Users'],
    ['audit', Audit, 'Audit explorer'],
  ] as [string, Type<unknown>, string][])('renders the %s screen', async (_name, page, heading) => {
    const fixture = TestBed.createComponent(page);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('h1')?.textContent).toContain(heading);
  });

  it('submits a required comment with an approval decision', async () => {
    const fixture = TestBed.createComponent(Approvals);
    await fixture.whenStable();
    const component = fixture.componentInstance;
    component.comments['42'] = 'Reviewed and approved';
    await component.decide('42', 'APPROVE');
    expect(api.post).toHaveBeenCalledWith('/approvals/42/decision', {
      decision: 'APPROVE',
      comment: 'Reviewed and approved',
    });
  });

  it('shows an audit empty state only after a successful empty search', async () => {
    const fixture = TestBed.createComponent(Audit);
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('No events match these filters.');
    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
  });

  it('does not present an audit request failure as an empty result', async () => {
    api.get.mockRejectedValueOnce(new Error('Audit service unavailable'));
    const fixture = TestBed.createComponent(Audit);
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Audit service unavailable');
    expect(fixture.nativeElement.textContent).not.toContain('No events match these filters.');
  });
});

function responseFor(path: string): unknown {
  if (path === '/dashboard') {
    return {
      callsToday: 3,
      denialsToday: 1,
      pendingApprovals: 0,
      activeUsers: 1,
      topTools: [],
      recentActivity: [],
    };
  }
  if (path === '/access/me') {
    return { roles: [{ key: 'DEVELOPER', depth: 0 }], permissions: [] };
  }
  if (path === '/access/roles') {
    return [
      { key: 'DEVELOPER', name: 'Developer', parentRole: null, canApprove: false, isAdmin: false },
    ];
  }
  if (path === '/access/permissions' || path === '/agent-tokens' || path === '/approvals') {
    return [];
  }
  if (path === '/servers') {
    return [];
  }
  if (path === '/users') {
    return [
      {
        id: userId,
        email: 'admin@agentgate.test',
        consoleRole: 'admin',
        isActive: true,
        mustChangePassword: false,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ];
  }
  if (path === `/access/users/${userId}/roles`) {
    return [];
  }
  if (path === '/audit') {
    return { items: [], nextCursor: null };
  }
  return {};
}
