import { expect, test } from '@playwright/test';

const userId = '00000000-0000-4000-8000-000000000001';

function session(consoleRole: 'admin' | 'approver' | 'member') {
  return {
    accessToken: 'test-session-token',
    user: {
      id: userId,
      email: `${consoleRole}@agentgate.test`,
      consoleRole,
      isActive: true,
      mustChangePassword: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  };
}

async function signIn(
  page: import('@playwright/test').Page,
  consoleRole: 'admin' | 'approver' | 'member',
): Promise<void> {
  await page.route('**/api/v1/auth/login', async (route) => {
    await route.fulfill({ json: session(consoleRole) });
  });
  await page.goto('/login');
  await page.getByLabel('Work email').fill(`${consoleRole}@agentgate.test`);
  await page.getByLabel('Password').fill('temporary-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test('redirects unauthenticated visitors to the sign-in form', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('heading', { level: 1, name: 'Welcome back' })).toBeVisible();
  await expect(page.getByLabel('Work email')).toBeVisible();
  await expect(page.getByLabel('Password')).toBeVisible();
});

test('signs in and loads the dashboard', async ({ page }) => {
  await page.route('**/api/v1/auth/login', async (route) => {
    await route.fulfill({
      json: {
        accessToken: 'test-session-token',
        user: {
          id: '00000000-0000-4000-8000-000000000001',
          email: 'admin@agentgate.test',
          consoleRole: 'admin',
          isActive: true,
          mustChangePassword: false,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      },
    });
  });
  await page.route('**/api/v1/dashboard', async (route) => {
    await route.fulfill({
      json: {
        callsToday: 12,
        denialsToday: 2,
        pendingApprovals: 1,
        activeUsers: 4,
        topTools: [{ toolName: 'pgdemo__query', calls: 8 }],
        recentActivity: [],
      },
    });
  });
  await page.goto('/login');
  await page.getByLabel('Work email').fill('admin@agentgate.test');
  await page.getByLabel('Password').fill('temporary-password');
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
  await expect(page.getByText('12', { exact: true })).toBeVisible();
  await expect(page.getByText('pgdemo__query')).toBeVisible();
});

test('creates a personal token and displays client connection settings once', async ({ page }) => {
  let tokenCreated = false;
  await page.route('**/api/v1/access/me', async (route) => {
    await route.fulfill({ json: { roles: [], permissions: [] } });
  });
  await page.route('**/api/v1/agent-tokens', async (route) => {
    if (route.request().method() === 'POST') {
      tokenCreated = true;
      await route.fulfill({
        status: 201,
        json: {
          token: 'ag_one-time-test-secret',
          record: {
            id: '00000000-0000-4000-8000-000000000002',
            name: 'test client',
            createdAt: '2026-01-01T00:00:00.000Z',
            expiresAt: '2027-01-01T00:00:00.000Z',
            revokedAt: null,
          },
        },
      });
      return;
    }
    await route.fulfill({
      json: tokenCreated
        ? [
            {
              id: '00000000-0000-4000-8000-000000000002',
              name: 'test client',
              createdAt: '2026-01-01T00:00:00.000Z',
              expiresAt: '2027-01-01T00:00:00.000Z',
              revokedAt: null,
            },
          ]
        : [],
    });
  });
  await signIn(page, 'member');

  await expect(page.getByRole('heading', { name: 'My access' })).toBeVisible();
  await page.getByLabel('Token name').fill('test client');
  await page.getByRole('button', { name: 'Create token' }).click();
  await expect(
    page.getByText('Token created. Copy it now; it will not be shown again.'),
  ).toBeVisible();
  await expect(page.locator('pre').first()).toHaveText('ag_one-time-test-secret');
  const vscodeSettings = page.locator('details').nth(0);
  await vscodeSettings.locator('summary').click();
  await expect(vscodeSettings.locator('pre')).toContainText('"servers"');
  const cursorSettings = page.locator('details').nth(1);
  await cursorSettings.locator('summary').click();
  await expect(cursorSettings.locator('pre')).toContainText('"mcpServers"');
});

test('allows an approver to decide with a required comment', async ({ page }) => {
  let pending = true;
  await page.route('**/api/v1/access/me', async (route) => {
    await route.fulfill({ json: { roles: [], permissions: [] } });
  });
  await page.route('**/api/v1/agent-tokens', async (route) => {
    await route.fulfill({ json: [] });
  });
  await page.route('**/api/v1/approvals', async (route) => {
    await route.fulfill({
      json: pending
        ? [
            {
              requestNumber: '17',
              requesterEmail: 'member@agentgate.test',
              toolName: 'pgdemo__query',
              approverRole: 'LEAD_DEVELOPER',
              createdAt: '2026-01-01T00:00:00.000Z',
              expiresAt: '2026-01-01T00:30:00.000Z',
            },
          ]
        : [],
    });
  });
  await page.route('**/api/v1/approvals/17/decision', async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      decision: 'APPROVE',
      comment: 'Reviewed for safe execution',
    });
    pending = false;
    await route.fulfill({ json: { requestNumber: '17', status: 'APPROVED' } });
  });
  await signIn(page, 'approver');
  await page.getByRole('link', { name: 'Approvals' }).click();
  await expect(page.getByRole('heading', { name: 'Approvals inbox' })).toBeVisible();
  const comment = page.getByLabel('Decision comment (required)');
  await expect(page.getByRole('button', { name: 'Approve' })).toBeDisabled();
  await comment.fill('Reviewed for safe execution');
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Request #17 was approved.')).toBeVisible();
});

test('registers an MCP server without retaining its credential in the form', async ({ page }) => {
  let servers: unknown[] = [];
  await page.route('**/api/v1/dashboard', async (route) => {
    await route.fulfill({
      json: {
        callsToday: 0,
        denialsToday: 0,
        pendingApprovals: 0,
        activeUsers: 1,
        topTools: [],
        recentActivity: [],
      },
    });
  });
  await page.route('**/api/v1/servers', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as {
        name: string;
        prefix: string;
        environment: string;
        configuration: { transport: string; url: string };
      };
      expect(body.name).toBe('Test tools');
      expect(body.configuration.url).toBe('https://tools.agentgate.test/mcp');
      expect(JSON.stringify(body)).toContain('example-secret');
      servers = [
        {
          id: '00000000-0000-4000-8000-000000000003',
          name: body.name,
          prefix: body.prefix,
          environment: body.environment,
          configuration: body.configuration,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ];
      await route.fulfill({ status: 201, json: servers[0] });
      return;
    }
    await route.fulfill({ json: servers });
  });
  await signIn(page, 'admin');
  await page.getByRole('link', { name: 'Servers & tools' }).click();
  await expect(page.getByRole('heading', { name: 'Servers & tools' })).toBeVisible();
  await expect(page.getByText('No MCP servers registered.')).toBeVisible();
  await page.getByLabel('Name', { exact: true }).fill('Test tools');
  await page.getByLabel('Tool prefix').fill('testtools');
  await page.getByLabel('Server URL').fill('https://tools.agentgate.test/mcp');
  await page
    .getByLabel('Credentials (JSON object)')
    .fill('{"Authorization":"Bearer example-secret"}');
  await page.getByRole('button', { name: 'Register server' }).click();
  await expect(
    page.getByText('MCP server registered. Discover its tools to review them.'),
  ).toBeVisible();
  await expect(page.getByLabel('Credentials (JSON object)')).toHaveValue('{}');
  await expect(page.getByRole('row', { name: /Test tools/ })).toBeVisible();
});
