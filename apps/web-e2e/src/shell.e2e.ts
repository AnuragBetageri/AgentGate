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
  await expect(vscodeSettings.locator('pre')).toContainText(
    `"url": "${new URL('/mcp', page.url()).href}"`,
  );
  const cursorSettings = page.locator('details').nth(1);
  await cursorSettings.locator('summary').click();
  await expect(cursorSettings.locator('pre')).toContainText('"mcpServers"');
});

test('submits a team-scoped temporary access request', async ({ page }) => {
  let submitted: unknown;
  const teamId = '00000000-0000-4000-8000-000000000003';
  await page.route('**/api/v1/access/me', (route) =>
    route.fulfill({ json: { roles: [], permissions: [] } }),
  );
  await page.route('**/api/v1/agent-tokens', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/v1/access/temporary', async (route) => {
    if (route.request().method() === 'POST') {
      submitted = route.request().postDataJSON();
      await route.fulfill({ status: 201, json: { id: 'request-one' } });
      return;
    }
    await route.fulfill({
      json: {
        teams: [{ id: teamId, name: 'Payments' }],
        roles: [{ key: 'DEVELOPER', name: 'Developer' }],
        requests: submitted
          ? [
              {
                id: 'request-one',
                role: 'DEVELOPER',
                team: 'Payments',
                minutes: 45,
                reason: 'Release review',
                requesterEmail: 'member@agentgate.test',
                status: 'PENDING',
                canDecide: false,
              },
            ]
          : [],
      },
    });
  });
  await signIn(page, 'member');
  await page.getByRole('link', { name: 'Temporary access' }).click();
  await expect(page.getByRole('heading', { name: 'Temporary access' })).toBeVisible();
  await page.getByLabel('Role', { exact: true }).selectOption('DEVELOPER');
  await page.getByLabel('Scope').selectOption(teamId);
  await page.getByLabel('Duration in minutes', { exact: false }).fill('45');
  await page.getByLabel('Reason', { exact: true }).fill('Release review');
  await page.getByRole('button', { name: 'Request access' }).click();

  await expect(page.getByText('Temporary access requested.')).toBeVisible();
  await expect(page.getByRole('row', { name: /Payments.*Pending/ })).toBeVisible();
  expect(submitted).toEqual({ role: 'DEVELOPER', teamId, minutes: 45, reason: 'Release review' });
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

const adminNavLabels = [
  'Overview',
  'My access',
  'Temporary access',
  'Approvals',
  'Servers & tools',
  'Roles & policies',
  'Users',
  'Audit',
];

test('keeps every navigation link visible on narrower desktop screens', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await signIn(page, 'admin');

  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  for (const label of adminNavLabels) {
    await expect(nav.getByRole('link', { name: label, exact: true })).toBeInViewport({ ratio: 1 });
  }
});

test('opens a menu with every navigation link on small screens', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, 'admin');

  const menuButton = page.getByRole('button', { name: 'Menu' });
  const signOut = page.getByRole('button', { name: 'Sign out' });
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await expect(signOut).toBeHidden();
  await menuButton.click();
  await expect(menuButton).toHaveAttribute('aria-expanded', 'true');
  await expect(signOut).toBeInViewport({ ratio: 1 });
  await expect(page.locator('#app-menu').getByText('admin@agentgate.test')).toBeVisible();

  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  for (const label of adminNavLabels) {
    await expect(nav.getByRole('link', { name: label, exact: true })).toBeInViewport({ ratio: 1 });
  }
  await nav.getByRole('link', { name: 'Audit', exact: true }).click();
  await expect(page).toHaveURL(/\/audit$/);
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
});

test('switches appearance with a single click', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await signIn(page, 'member');

  await page.getByRole('button', { name: 'Switch to dark appearance' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Switch to light appearance' }).click();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.+/);
});

test('lists policies compactly and removes one with a confirmed bin button', async ({ page }) => {
  const deleted: string[] = [];
  const policy = {
    id: '00000000-0000-4000-8000-000000000010',
    role: 'DEVELOPER',
    toolPattern: 'demo__query',
    effect: 'ALLOW',
    reason: 'Allow read-only SELECT queries for developers',
    rules: [
      { argument: 'sql', operator: 'SQL_STATEMENT_IN', value: ['SELECT'] },
      {
        operator: 'ANY',
        rules: Array.from({ length: 12 }, (_, index) => ({
          argument: `a_really_long_argument_name_${index}`,
          operator: 'ARG_EQUALS',
          value: `an-equally-long-value-${index}`,
        })),
      },
    ],
  };
  await page.route('**/api/v1/access/roles', (route) =>
    route.fulfill({
      json: [
        {
          key: 'DEVELOPER',
          name: 'Developer',
          parentRole: null,
          canApprove: false,
          isAdmin: false,
        },
      ],
    }),
  );
  await page.route('**/api/v1/access/permissions', (route) => route.fulfill({ json: [policy] }));
  await page.route('**/api/v1/access/permissions/*', async (route) => {
    deleted.push(route.request().url());
    await route.fulfill({ status: 204 });
  });
  await page.route('**/api/v1/users', (route) => route.fulfill({ json: [] }));
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, 'admin');
  await page.getByRole('link', { name: 'Roles & policies' }).click();

  const card = page.locator('article', {
    has: page.getByRole('heading', { name: 'Current policies' }),
  });
  await expect(card.getByText('sql: SELECT only')).toBeVisible();
  const remove = card.getByRole('button', { name: 'Remove policy demo__query for DEVELOPER' });
  await expect(remove).toBeVisible();
  const cardBox = await card.boundingBox();
  const removeBox = await remove.boundingBox();
  expect(removeBox && cardBox && removeBox.x + removeBox.width <= cardBox.x + cardBox.width).toBe(
    true,
  );

  await remove.click();
  expect(deleted).toHaveLength(0);
  await card
    .getByRole('button', { name: 'Confirm removing policy demo__query for DEVELOPER' })
    .click();
  await expect(page.getByText('Policy removed.')).toBeVisible();
  expect(deleted).toHaveLength(1);
});

test('lists effective tool policies compactly and filters them', async ({ page }) => {
  const permissions = Array.from({ length: 7 }, (_, index) => ({
    role: index === 6 ? 'finance' : 'developer',
    toolPattern: index === 6 ? 'ledger.export' : `repo.tool_${index}`,
    effect: index === 6 ? 'APPROVAL_REQUIRED' : 'ALLOW',
    reason: index === 6 ? 'Exports need a second pair of eyes.' : null,
    approverRole: index === 6 ? 'finance-lead' : null,
    rules:
      index === 6 ? [{ operator: 'SQL_STATEMENT_IN', argument: 'sql', value: ['SELECT'] }] : [],
  }));
  await page.route('**/api/v1/access/me', (route) =>
    route.fulfill({ json: { roles: [{ key: 'developer', depth: 0 }], permissions } }),
  );
  await page.route('**/api/v1/agent-tokens', (route) => route.fulfill({ json: [] }));
  await signIn(page, 'member');
  await page.getByRole('link', { name: 'My access' }).click();

  const card = page.locator('article', { hasText: 'Effective tool policies' });
  const items = card.locator('.policy-item');
  await expect(items).toHaveCount(7);

  await card.getByLabel('Filter policies').fill('needs approval finance');
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText('ledger.export');
  await expect(items.first()).toContainText('sql: SELECT only');

  await card.getByLabel('Filter policies').fill('nothing-matches');
  await expect(items).toHaveCount(0);
  await expect(card.getByText('No policies match')).toBeVisible();
});
