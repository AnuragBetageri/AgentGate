import { expect, test, type Page } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * AgentGate Interactive End-User Demo Showcase
 *
 * Opens three isolated browser windows (Admin, Member, Approver) and walks
 * through every implemented feature, including live cross-user interactions
 * and real MCP tool calls against the local gateway.
 *
 * Run in Playwright Debug Mode so you can step through or resume at each checkpoint:
 *   pnpm exec playwright test -c apps/web-e2e/playwright.demo.config.mts --debug
 */

const REPO_ROOT = process.cwd();
const BASE_URL = process.env['DEMO_BASE_URL'] || 'http://localhost:4200';
const MCP_URL = process.env['DEMO_MCP_URL'] || 'http://localhost:3000/mcp';
const UPSTREAM_MCP_URL = process.env['DEMO_UPSTREAM_MCP_URL'] || 'http://localhost:4000/mcp';
const GITHUB_MCP_URL = process.env['DEMO_GITHUB_MCP_URL'] || 'https://api.githubcopilot.com/mcp/';

const ACCOUNTS = {
  admin: 'admin@agentgate.test',
  member: 'member@agentgate.test',
  approver: 'approver@agentgate.test',
} as const;

interface AgentLogEntry {
  readonly label: string;
  readonly status: 'ok' | 'denied' | 'pending' | 'info';
  readonly detail: string;
}

function loadDotEnv(): Record<string, string> {
  const envPath = resolve(REPO_ROOT, '.env');
  const parsed: Record<string, string> = {};
  if (!existsSync(envPath)) {
    return parsed;
  }
  const content = readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const separator = line.indexOf('=');
    if (separator === -1) {
      continue;
    }
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    parsed[key] = value;
  }
  return parsed;
}

function getEnv(dotEnv: Record<string, string>, name: string): string {
  const value = process.env[name] || dotEnv[name];
  if (!value) {
    throw new Error(
      `Missing ${name}. Set it in .env (or your shell) and run "pnpm nx run server:seed-demo" first.`,
    );
  }
  return value;
}

function rotatedPassword(tempPassword: string): string {
  return `${tempPassword}!Demo1`;
}

async function assertServicesReachable(): Promise<void> {
  const healthUrl = MCP_URL.replace(/\/mcp$/, '/healthz');
  const checks = [
    { name: 'AgentGate Web Console', url: BASE_URL },
    { name: 'AgentGate Backend Server', url: healthUrl },
    { name: 'Demo Postgres MCP Server', url: UPSTREAM_MCP_URL.replace(/\/mcp$/, '/healthz') },
  ];
  for (const check of checks) {
    try {
      const response = await fetch(check.url);
      if (!response.ok && response.status !== 404) {
        throw new Error(`HTTP ${response.status}`);
      }
    } catch (error) {
      throw new Error(
        `${check.name} is not reachable at ${check.url}. Start all local services first (docker compose up -d, pnpm nx serve server, pnpm nx serve web). Cause: ${String(error)}`,
        { cause: error },
      );
    }
  }
}

async function showDemoBanner(
  page: Page,
  persona: 'WINDOW 1 · ADMIN' | 'WINDOW 2 · MEMBER' | 'WINDOW 3 · APPROVER',
  stepTitle: string,
  subtitle: string,
): Promise<void> {
  const accent = persona.includes('ADMIN')
    ? '#1d4ed8'
    : persona.includes('MEMBER')
      ? '#0f766e'
      : '#b45309';

  await page.evaluate(
    ({ personaText, stepText, subText, accentColor }) => {
      const existing = document.getElementById('ag-demo-banner');
      if (existing) {
        existing.remove();
      }
      const banner = document.createElement('div');
      banner.id = 'ag-demo-banner';
      Object.assign(banner.style, {
        position: 'fixed',
        top: '12px',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: '99999',
        pointerEvents: 'none',
        background: '#0f172a',
        color: '#f8fafc',
        border: `2px solid ${accentColor}`,
        borderRadius: '999px',
        padding: '8px 18px',
        boxShadow: '0 10px 28px rgba(15, 23, 42, 0.35)',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        fontSize: '13px',
        lineHeight: '1.3',
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        maxWidth: '90vw',
      });

      const pill = document.createElement('span');
      pill.textContent = personaText;
      Object.assign(pill.style, {
        background: accentColor,
        color: '#ffffff',
        fontWeight: '700',
        fontSize: '11px',
        letterSpacing: '0.04em',
        padding: '3px 9px',
        borderRadius: '999px',
        whiteSpace: 'nowrap',
      });

      const textWrap = document.createElement('span');
      const strong = document.createElement('strong');
      strong.textContent = stepText;
      const sep = document.createTextNode(' — ');
      const sub = document.createElement('span');
      sub.textContent = subText;
      sub.style.color = '#cbd5e1';

      textWrap.append(strong, sep, sub);
      banner.append(pill, textWrap);
      document.body.appendChild(banner);
    },
    { personaText: persona, stepText: stepTitle, subText: subtitle, accentColor: accent },
  );
}

async function showAgentOverlay(page: Page, entries: readonly AgentLogEntry[]): Promise<void> {
  await page.evaluate((logEntries) => {
    const existing = document.getElementById('ag-demo-agent-panel');
    if (existing) {
      existing.remove();
    }
    const panel = document.createElement('aside');
    panel.id = 'ag-demo-agent-panel';
    Object.assign(panel.style, {
      position: 'fixed',
      right: '16px',
      bottom: '16px',
      width: '500px',
      maxWidth: 'calc(100vw - 32px)',
      maxHeight: '55vh',
      overflowY: 'auto',
      zIndex: '99998',
      background: '#0b1220',
      color: '#e2e8f0',
      border: '1px solid #334155',
      borderRadius: '12px',
      padding: '14px 16px',
      boxShadow: '0 16px 40px rgba(2, 6, 23, 0.5)',
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      fontSize: '12px',
      lineHeight: '1.45',
    });

    const header = document.createElement('div');
    header.textContent = 'LIVE MCP AGENT CALLS → http://localhost:3000/mcp';
    Object.assign(header.style, {
      fontWeight: '700',
      fontSize: '11px',
      letterSpacing: '0.06em',
      color: '#38bdf8',
      marginBottom: '10px',
      borderBottom: '1px solid #1e293b',
      paddingBottom: '6px',
    });
    panel.appendChild(header);

    const badgeColors: Record<string, string> = {
      ok: '#16a34a',
      denied: '#dc2626',
      pending: '#d97706',
      info: '#2563eb',
    };

    for (const item of logEntries) {
      const row = document.createElement('div');
      Object.assign(row.style, {
        marginBottom: '10px',
        padding: '8px 10px',
        borderRadius: '8px',
        background: '#111827',
        borderLeft: `3px solid ${badgeColors[item.status] ?? '#64748b'}`,
      });
      const title = document.createElement('div');
      title.textContent = item.label;
      title.style.fontWeight = '700';
      title.style.color = '#f8fafc';
      title.style.marginBottom = '4px';

      const body = document.createElement('pre');
      body.textContent = item.detail;
      Object.assign(body.style, {
        margin: '0',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
        color: '#cbd5e1',
        fontFamily: 'inherit',
        fontSize: '11.5px',
      });

      row.append(title, body);
      panel.appendChild(row);
    }

    document.body.appendChild(panel);
  }, entries);
}

async function signInPersona(
  page: Page,
  email: string,
  tempPassword: string,
  newPassword: string,
): Promise<void> {
  await page.goto('/login');
  await expect(page.getByRole('heading', { level: 1, name: 'Welcome back' })).toBeVisible();

  const tryLogin = async (password: string): Promise<boolean> => {
    await page.getByLabel('Work email').fill(email);
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForTimeout(700);
    return !page.url().includes('/login');
  };

  let signedIn = await tryLogin(tempPassword);
  if (!signedIn) {
    signedIn = await tryLogin(newPassword);
  }
  if (!signedIn) {
    throw new Error(
      `Unable to sign in as ${email}. Check AG_DEMO_*_PASSWORD in .env or re-seed the demo accounts.`,
    );
  }

  // Handle forced first-login password rotation cleanly if prompted
  if (page.url().includes('/change-password')) {
    await expect(page.getByRole('heading', { level: 1, name: 'Set a new password' })).toBeVisible();
    await page.getByLabel('Temporary password').fill(tempPassword);
    await page.getByLabel('New password', { exact: true }).fill(newPassword);
    await page.getByLabel('Confirm new password').fill(newPassword);
    await page.getByRole('button', { name: 'Update password' }).click();
    await page.waitForURL((url) => !url.pathname.includes('/change-password'));
  }
}

async function withMcpClient<T>(
  agentToken: string,
  run: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({ name: 'agentgate-live-demo', version: '0.1.0' });
  const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
    requestInit: {
      headers: {
        authorization: `Bearer ${agentToken}`,
      },
    },
  });
  await client.connect(transport);
  try {
    return await run(client);
  } finally {
    await client.close();
  }
}

function extractToolText(result: object): string {
  const content = 'content' in result ? result.content : undefined;
  if (!Array.isArray(content)) {
    return JSON.stringify(result);
  }
  return content
    .map((item) => {
      if (item && typeof item === 'object' && 'text' in item) {
        return String((item as { text: unknown }).text);
      }
      return JSON.stringify(item);
    })
    .join('\n');
}

function summarize(text: string, maxLength = 260): string {
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

function firstOpenPrNumber(text: string): number | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && 'pull_requests' in parsed
        ? (parsed as { pull_requests: unknown }).pull_requests
        : [];
    if (Array.isArray(list)) {
      const first = list.find(
        (item): item is { number: number } =>
          !!item && typeof item === 'object' && 'number' in item && typeof item.number === 'number',
      );
      if (first) {
        return first.number;
      }
    }
  } catch {
    // Fall back to regex if response format wraps JSON in text
  }
  const match = /"number"\s*:\s*(\d+)/.exec(text);
  return match ? Number(match[1]) : undefined;
}

async function enableTool(
  page: Page,
  toolName: string,
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL',
): Promise<void> {
  const row = page.locator('tr', {
    has: page.locator('code', { hasText: new RegExp(`^${toolName}$`) }),
  });
  await expect(row).toBeVisible();
  await row.getByRole('combobox').selectOption(riskLevel);
  await row.getByRole('checkbox').check();
  await row.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(`${toolName} updated.`)).toBeVisible();
}

test('AgentGate full cross-user end-to-end showcase', async ({ browser }) => {
  await assertServicesReachable();
  const dotEnv = loadDotEnv();
  const adminTemp = getEnv(dotEnv, 'AG_DEMO_ADMIN_PASSWORD');
  const memberTemp = getEnv(dotEnv, 'AG_DEMO_MEMBER_PASSWORD');
  const approverTemp = getEnv(dotEnv, 'AG_DEMO_APPROVER_PASSWORD');
  const githubToken = process.env['AG_DEMO_GITHUB_TOKEN'] || dotEnv['AG_DEMO_GITHUB_TOKEN'] || '';
  const githubOwner =
    process.env['AG_DEMO_GITHUB_OWNER'] || dotEnv['AG_DEMO_GITHUB_OWNER'] || 'AnuragBetageri';
  const githubRepo =
    process.env['AG_DEMO_GITHUB_REPO'] || dotEnv['AG_DEMO_GITHUB_REPO'] || 'test-mcp';
  const githubEnabled = Boolean(githubToken);

  // Create three isolated browser contexts (separate windows & tab-scoped sessionStorage)
  const adminContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const approverContext = await browser.newContext();

  const adminPage = await adminContext.newPage();
  const memberPage = await memberContext.newPage();
  const approverPage = await approverContext.newPage();

  const agentLogs: AgentLogEntry[] = [];

  try {
    // =========================================================================
    // CHECKPOINT 1: ADMIN SIGN-IN & WORKSPACE OVERVIEW
    // =========================================================================
    await adminPage.bringToFront();
    await signInPersona(adminPage, ACCOUNTS.admin, adminTemp, rotatedPassword(adminTemp));
    await expect(adminPage.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
    await showDemoBanner(
      adminPage,
      'WINDOW 1 · ADMIN',
      'Step 1: Admin Overview',
      'Full admin navigation, live metrics & baseline activity',
    );
    await adminPage.pause();

    // =========================================================================
    // CHECKPOINT 2: ADMIN — USERS MANAGEMENT
    // =========================================================================
    await adminPage.getByRole('link', { name: 'Users' }).click();
    await expect(adminPage.getByRole('heading', { level: 1, name: 'Users' })).toBeVisible();
    await showDemoBanner(
      adminPage,
      'WINDOW 1 · ADMIN',
      'Step 2: Users & Account Governance',
      'Console roles, password-change badges & instant activation/deactivation',
    );
    await adminPage.pause();

    // =========================================================================
    // CHECKPOINT 3: ADMIN — REGISTER MCP SERVER, DISCOVER & ENABLE TOOLS
    // =========================================================================
    await adminPage.getByRole('link', { name: 'Servers & tools' }).click();
    await expect(
      adminPage.getByRole('heading', { level: 1, name: 'Servers & tools' }),
    ).toBeVisible();

    await expect(adminPage.getByText('Loading servers…')).toBeHidden();
    const existingDemoRow = adminPage.getByRole('row', { name: /\bdemo\b/ });
    if ((await existingDemoRow.count()) === 0) {
      await adminPage.getByLabel('Name', { exact: true }).fill('Demo Postgres');
      await adminPage.getByLabel('Tool prefix').fill('demo');
      await adminPage.getByLabel('Environment').selectOption('development');
      await adminPage.getByLabel('Transport').selectOption('http');
      await adminPage.getByLabel('Server URL').fill(UPSTREAM_MCP_URL);
      await adminPage.getByLabel('Credentials (JSON object)').fill('{}');
      await expect(adminPage.getByLabel('Name', { exact: true })).toHaveValue('Demo Postgres');
      await adminPage.getByRole('button', { name: 'Register server' }).click();
      await expect(existingDemoRow).toBeVisible();
    }

    await existingDemoRow.getByRole('button', { name: 'Discover' }).click();
    await expect(adminPage.getByRole('heading', { name: 'Discovered tools' })).toBeVisible();

    // Enable list_tables (LOW) and query (MEDIUM)
    await enableTool(adminPage, 'list_tables', 'LOW');
    await enableTool(adminPage, 'query', 'MEDIUM');

    if (githubEnabled) {
      const existingGithubRow = adminPage.locator('tr', {
        has: adminPage.locator('code', { hasText: /^github$/ }),
      });
      if ((await existingGithubRow.count()) === 0) {
        await adminPage.getByLabel('Name', { exact: true }).fill('GitHub MCP');
        await adminPage.getByLabel('Tool prefix').fill('github');
        await adminPage.getByLabel('Environment').selectOption('development');
        await adminPage.getByLabel('Transport').selectOption('http');
        await adminPage.getByLabel('Server URL').fill(GITHUB_MCP_URL);
        await adminPage.getByLabel('Credentials (JSON object)').fill(
          JSON.stringify({
            Authorization: `Bearer ${githubToken}`,
            'X-MCP-Toolsets': 'repos,issues,pull_requests',
          }),
        );
        await expect(adminPage.getByLabel('Name', { exact: true })).toHaveValue('GitHub MCP');
        await adminPage.getByRole('button', { name: 'Register server' }).click();
        await expect(existingGithubRow).toBeVisible();
      }

      await existingGithubRow.getByRole('button', { name: 'Discover' }).click();
      await expect(adminPage.getByText(/Discovered \d+ tools from GitHub MCP\./)).toBeVisible();

      await enableTool(adminPage, 'list_issues', 'LOW');
      await enableTool(adminPage, 'list_pull_requests', 'LOW');
      await enableTool(adminPage, 'merge_pull_request', 'HIGH');
      await enableTool(adminPage, 'delete_file', 'CRITICAL');
    }

    await showDemoBanner(
      adminPage,
      'WINDOW 1 · ADMIN',
      'Step 3: MCP Registry & Tool Governance',
      githubEnabled
        ? 'Registered Demo Postgres + GitHub MCP, discovered tools, rated risk & enabled curated subset'
        : 'Registered Demo Postgres, discovered tools, rated risk & enabled',
    );
    await adminPage.pause();

    // =========================================================================
    // CHECKPOINT 4: ADMIN — ROLES & FINE-GRAINED POLICIES
    // =========================================================================
    await adminPage.getByRole('link', { name: 'Roles & policies' }).click();
    await expect(
      adminPage.getByRole('heading', { level: 1, name: 'Roles & policies' }),
    ).toBeVisible();

    // Show member's role grants in the Grant/Revoke card
    const memberOption = adminPage
      .locator('#grantUser option')
      .filter({ hasText: ACCOUNTS.member });
    const memberOptionValue = await memberOption.first().getAttribute('value');
    if (memberOptionValue) {
      await adminPage.locator('#grantUser').selectOption(memberOptionValue);
    }

    // Add ALLOW + SQL_STATEMENT_IN policy for demo__query if not already present
    const existingQueryPolicy = adminPage
      .locator('.policy-item')
      .filter({ hasText: 'demo__query' })
      .filter({ hasText: 'DEVELOPER' })
      .filter({ hasText: 'Allow' })
      .first();
    if ((await existingQueryPolicy.count()) === 0) {
      await adminPage.locator('#policyRole').selectOption('DEVELOPER');
      await adminPage.locator('#toolPattern').fill('demo__query');
      await adminPage.locator('#effect').selectOption('ALLOW');
      await adminPage.locator('#reason').fill('Allow read-only SELECT queries for developers');
      await adminPage
        .locator('#rulesJson')
        .fill('[{"argument":"sql","operator":"SQL_STATEMENT_IN","value":["SELECT"]}]');
      await adminPage.getByRole('button', { name: 'Add policy' }).click();
      await expect(existingQueryPolicy).toBeVisible();
    }

    // Add APPROVAL_REQUIRED policy for demo__list_tables if not already present
    const existingListTablesPolicy = adminPage
      .locator('.policy-item')
      .filter({ hasText: 'demo__list_tables' })
      .filter({ hasText: 'DEVELOPER' })
      .filter({ hasText: 'Needs approval' })
      .first();
    if ((await existingListTablesPolicy.count()) === 0) {
      await adminPage.locator('#policyRole').selectOption('DEVELOPER');
      await adminPage.locator('#toolPattern').fill('demo__list_tables');
      await adminPage.locator('#effect').selectOption('APPROVAL_REQUIRED');
      await adminPage.locator('#approverRole').selectOption('LEAD_DEVELOPER');
      await adminPage.locator('#reason').fill('Schema inspection requires lead developer approval');
      await adminPage.locator('#rulesJson').fill('[]');
      await adminPage.getByRole('button', { name: 'Add policy' }).click();
      await expect(existingListTablesPolicy).toBeVisible();
    }

    if (githubEnabled) {
      const existingGithubDeleteDeny = adminPage
        .locator('.policy-item')
        .filter({ hasText: 'github__delete_file' })
        .filter({ hasText: 'DEVELOPER' })
        .filter({ hasText: 'Deny' })
        .first();
      if ((await existingGithubDeleteDeny.count()) === 0) {
        await adminPage.locator('#policyRole').selectOption('DEVELOPER');
        await adminPage.locator('#toolPattern').fill('github__delete_file');
        await adminPage.locator('#effect').selectOption('DENY');
        await adminPage
          .locator('#reason')
          .fill('Developers cannot delete repository files directly');
        await adminPage.locator('#rulesJson').fill('[]');
        await adminPage.getByRole('button', { name: 'Add policy' }).click();
        await expect(existingGithubDeleteDeny).toBeVisible();
      }

      const existingGithubMergeApproval = adminPage
        .locator('.policy-item')
        .filter({ hasText: 'github__merge_pull_request' })
        .filter({ hasText: 'DEVELOPER' })
        .filter({ hasText: 'Merging pull requests requires lead developer approval' })
        .filter({ hasText: 'Needs approval' })
        .first();
      if ((await existingGithubMergeApproval.count()) === 0) {
        await adminPage.locator('#policyRole').selectOption('DEVELOPER');
        await adminPage.locator('#toolPattern').fill('github__merge_pull_request');
        await adminPage.locator('#effect').selectOption('APPROVAL_REQUIRED');
        await adminPage.locator('#approverRole').selectOption('LEAD_DEVELOPER');
        await adminPage
          .locator('#reason')
          .fill('Merging pull requests requires lead developer approval');
        await adminPage.locator('#rulesJson').fill('[]');
        await adminPage.getByRole('button', { name: 'Add policy' }).click();
        await expect(existingGithubMergeApproval).toBeVisible();
      }
    }

    await showDemoBanner(
      adminPage,
      'WINDOW 1 · ADMIN',
      'Step 4: Roles & Live Policies',
      githubEnabled
        ? 'SQL allowlist + list_tables approval + GitHub delete deny & PR merge approval'
        : 'SELECT-only rule on demo__query + LEAD_DEVELOPER approval on demo__list_tables',
    );
    await adminPage.pause();

    // =========================================================================
    // CHECKPOINT 5: SWITCH TO MEMBER WINDOW — MY ACCESS & AGENT TOKEN
    // =========================================================================
    await memberPage.bringToFront();
    await signInPersona(memberPage, ACCOUNTS.member, memberTemp, rotatedPassword(memberTemp));
    await expect(memberPage.getByRole('heading', { level: 1, name: 'My access' })).toBeVisible();

    const tokenName = `demo-vscode-${Date.now().toString().slice(-4)}`;
    await memberPage.getByLabel('Token name').fill(tokenName);
    await memberPage.getByRole('button', { name: 'Create token' }).click();
    await expect(
      memberPage.getByText('This secret is shown once. Save it before leaving this page.'),
    ).toBeVisible();

    const agentToken = (await memberPage.locator('pre').first().innerText()).trim();
    expect(agentToken).toMatch(/^ag_/);

    // Expand VS Code snippet so the audience can see the generated config
    await memberPage.locator('details').first().locator('summary').click();

    await showDemoBanner(
      memberPage,
      'WINDOW 2 · MEMBER',
      'Step 5: Member Access & One-Time Agent Token',
      'Scoped nav, inherited INTERN + DEVELOPER policies, and ready-to-copy MCP config',
    );
    await memberPage.pause();

    // =========================================================================
    // CHECKPOINT 6: LIVE MCP AGENT CALLS (LIST, ALLOW, DENY, APPROVAL REQUIRED)
    // =========================================================================
    let requestNumber = '';
    let githubMergeRequestNumber = '';
    let targetPrNumber: number | undefined;
    await withMcpClient(agentToken, async (client) => {
      // 6a. Discover tools visible to this member
      const { tools } = await client.listTools();
      agentLogs.push({
        label: '1. MCP tools/list',
        status: 'info',
        detail: `Visible tools: ${tools.map((t) => t.name).join(', ')}`,
      });

      // 6b. Allowed SELECT query
      const allowed = await client.callTool({
        name: 'demo__query',
        arguments: { sql: 'SELECT 1 AS demo_ok' },
      });
      expect(allowed.isError).toBeFalsy();
      agentLogs.push({
        label: '2. ALLOW · demo__query (SELECT 1 AS demo_ok)',
        status: 'ok',
        detail: extractToolText(allowed),
      });

      // 6c. Denied DELETE query (blocked by SQL_STATEMENT_IN argument rule)
      const denied = await client.callTool({
        name: 'demo__query',
        arguments: { sql: 'DELETE FROM users' },
      });
      expect(denied.isError).toBeTruthy();
      agentLogs.push({
        label: '3. DENY (Argument Rule) · demo__query (DELETE FROM users)',
        status: 'denied',
        detail: extractToolText(denied),
      });

      // 6d. Approval-required tool call (demo__list_tables)
      const pending = await client.callTool({
        name: 'demo__list_tables',
        arguments: {},
      });
      const pendingText = extractToolText(pending);
      requestNumber = /Approval request #(\d+) is pending/.exec(pendingText)?.[1] ?? '';
      expect(requestNumber).toMatch(/^\d+$/);
      agentLogs.push({
        label: '4. APPROVAL REQUIRED · demo__list_tables',
        status: 'pending',
        detail: pendingText,
      });

      if (githubEnabled) {
        // 6e. GitHub read allowed by inherited INTERN policy (github__list*)
        const ghIssues = await client.callTool({
          name: 'github__list_issues',
          arguments: { owner: githubOwner, repo: githubRepo, state: 'OPEN' },
        });
        expect(ghIssues.isError).toBeFalsy();
        agentLogs.push({
          label: `5. ALLOW (Inherited INTERN) · github__list_issues (${githubOwner}/${githubRepo})`,
          status: 'ok',
          detail: summarize(extractToolText(ghIssues)),
        });

        const ghPrs = await client.callTool({
          name: 'github__list_pull_requests',
          arguments: { owner: githubOwner, repo: githubRepo, state: 'open' },
        });
        expect(ghPrs.isError).toBeFalsy();
        const ghPrsText = extractToolText(ghPrs);
        targetPrNumber = firstOpenPrNumber(ghPrsText);
        agentLogs.push({
          label: `6. ALLOW (Inherited INTERN) · github__list_pull_requests (${githubOwner}/${githubRepo})`,
          status: 'ok',
          detail: summarize(ghPrsText),
        });

        // 6f. GitHub delete_file hard-denied before reaching GitHub
        const ghDeleteDenied = await client.callTool({
          name: 'github__delete_file',
          arguments: {
            owner: githubOwner,
            repo: githubRepo,
            path: 'README.md',
            message: 'Attempted unauthorized delete during demo',
            branch: 'main',
          },
        });
        expect(ghDeleteDenied.isError).toBeTruthy();
        agentLogs.push({
          label: '7. DENY · github__delete_file (README.md)',
          status: 'denied',
          detail: extractToolText(ghDeleteDenied),
        });

        // 6g. GitHub merge_pull_request held for LEAD_DEVELOPER approval
        const mergePrNumber = targetPrNumber ?? 2;
        const ghMergePending = await client.callTool({
          name: 'github__merge_pull_request',
          arguments: { owner: githubOwner, repo: githubRepo, pullNumber: mergePrNumber },
        });
        const ghMergePendingText = extractToolText(ghMergePending);
        githubMergeRequestNumber =
          /Approval request #(\d+) is pending/.exec(ghMergePendingText)?.[1] ?? '';
        expect(githubMergeRequestNumber).toMatch(/^\d+$/);
        agentLogs.push({
          label: `8. APPROVAL REQUIRED · github__merge_pull_request (#${mergePrNumber})`,
          status: 'pending',
          detail: ghMergePendingText,
        });
      }
    });

    await showAgentOverlay(memberPage, agentLogs);
    await showDemoBanner(
      memberPage,
      'WINDOW 2 · MEMBER',
      'Step 6: Live MCP Policy Enforcement',
      githubEnabled
        ? `Postgres + GitHub enforced through one token (#${requestNumber}, #${githubMergeRequestNumber})`
        : `SELECT allowed, DELETE denied by arg rule, list_tables paused (#${requestNumber || '?'})`,
    );
    await memberPage.pause();

    // =========================================================================
    // CHECKPOINT 7: SWITCH TO APPROVER WINDOW — REVIEW & APPROVE REQUEST(S)
    // =========================================================================
    await approverPage.bringToFront();
    await signInPersona(
      approverPage,
      ACCOUNTS.approver,
      approverTemp,
      rotatedPassword(approverTemp),
    );
    await approverPage.getByRole('link', { name: 'Approvals' }).click();
    await expect(
      approverPage.getByRole('heading', { level: 1, name: 'Approvals inbox' }),
    ).toBeVisible();
    await approverPage.getByRole('button', { name: 'Refresh inbox' }).click();

    const targetCard = requestNumber
      ? approverPage.locator('article.card', { hasText: `Request #${requestNumber}` })
      : approverPage.locator('article.card', { hasText: 'demo__list_tables' }).first();
    await expect(targetCard).toBeVisible();

    const githubTargetCard = githubMergeRequestNumber
      ? approverPage.locator('article.card', { hasText: `Request #${githubMergeRequestNumber}` })
      : null;
    if (githubTargetCard) {
      await expect(githubTargetCard).toBeVisible();
    }

    await showDemoBanner(
      approverPage,
      'WINDOW 3 · APPROVER',
      'Step 7: Approver Inbox (Before Decision)',
      'Tool arguments are intentionally hidden; comment is required before Approve/Deny enables',
    );
    await approverPage.pause();

    await targetCard
      .getByLabel('Decision comment (required)')
      .fill('Approved during live end-user showcase');
    await targetCard.getByRole('button', { name: 'Approve' }).click();
    await expect(approverPage.getByText(`Request #${requestNumber} was approved.`)).toBeVisible();

    if (githubTargetCard) {
      await githubTargetCard
        .getByLabel('Decision comment (required)')
        .fill('Approved PR merge on test-mcp during live showcase');
      await githubTargetCard.getByRole('button', { name: 'Approve' }).click();
      await expect(
        approverPage.getByText(`Request #${githubMergeRequestNumber} was approved.`),
      ).toBeVisible();
    }

    await showDemoBanner(
      approverPage,
      'WINDOW 3 · APPROVER',
      'Step 7b: Request(s) Approved',
      'Decision recorded — Member now has a 30-minute single-use approval per call',
    );
    await approverPage.pause();

    // =========================================================================
    // CHECKPOINT 8: BACK TO MEMBER WINDOW — RETRY SUCCEEDS & REPLAY BLOCKED
    // =========================================================================
    await memberPage.bringToFront();
    await withMcpClient(agentToken, async (client) => {
      const retryOk = await client.callTool({
        name: 'demo__list_tables',
        arguments: {},
      });
      expect(retryOk.isError).toBeFalsy();
      agentLogs.push({
        label: 'APPROVED RETRY · demo__list_tables',
        status: 'ok',
        detail: extractToolText(retryOk),
      });

      const replayBlocked = await client.callTool({
        name: 'demo__list_tables',
        arguments: {},
      });
      expect(replayBlocked.isError).toBeTruthy();
      agentLogs.push({
        label: 'REPLAY BLOCKED (Single-Use) · demo__list_tables',
        status: 'denied',
        detail: extractToolText(replayBlocked),
      });

      if (githubEnabled) {
        const mergePrNumber = targetPrNumber ?? 2;
        const ghMergeRetry = await client.callTool({
          name: 'github__merge_pull_request',
          arguments: { owner: githubOwner, repo: githubRepo, pullNumber: mergePrNumber },
        });
        if (targetPrNumber !== undefined) {
          expect(ghMergeRetry.isError).toBeFalsy();
        }
        agentLogs.push({
          label: `APPROVED RETRY · github__merge_pull_request (#${mergePrNumber})`,
          status: ghMergeRetry.isError ? 'denied' : 'ok',
          detail: summarize(extractToolText(ghMergeRetry)),
        });

        const ghMergeReplay = await client.callTool({
          name: 'github__merge_pull_request',
          arguments: { owner: githubOwner, repo: githubRepo, pullNumber: mergePrNumber },
        });
        expect(ghMergeReplay.isError).toBeTruthy();
        agentLogs.push({
          label: `REPLAY BLOCKED (Single-Use) · github__merge_pull_request (#${mergePrNumber})`,
          status: 'denied',
          detail: extractToolText(ghMergeReplay),
        });
      }
    });

    await showAgentOverlay(memberPage, agentLogs);
    await showDemoBanner(
      memberPage,
      'WINDOW 2 · MEMBER',
      'Step 8: Approved Retry & Replay Protection',
      githubEnabled
        ? 'Approved Postgres & GitHub retries ran; both second replays were blocked'
        : 'Identical retry succeeded with real DB tables; second replay was denied automatically',
    );
    await memberPage.pause();

    // =========================================================================
    // CHECKPOINT 9: BACK TO ADMIN WINDOW — AUDIT EXPLORER & LIVE DASHBOARD
    // =========================================================================
    await adminPage.bringToFront();
    await adminPage.getByRole('link', { name: 'Audit' }).click();
    await expect(
      adminPage.getByRole('heading', { level: 1, name: 'Audit explorer' }),
    ).toBeVisible();
    await adminPage.getByRole('button', { name: 'Refresh' }).click();
    await showDemoBanner(
      adminPage,
      'WINDOW 1 · ADMIN',
      'Step 9a: Append-Only Audit Explorer',
      'Every allow, deny & approval event logged with latency — zero tool arguments stored',
    );
    await adminPage.pause();

    await adminPage.getByRole('link', { name: 'Overview' }).click();
    await expect(adminPage.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
    await adminPage.getByRole('button', { name: 'Refresh' }).click();
    await showDemoBanner(
      adminPage,
      'WINDOW 1 · ADMIN',
      'Step 9b: Live Dashboard Metrics',
      'Updated calls today, denials today, pending approvals (0), top tools & recent activity',
    );
    await adminPage.pause();

    // =========================================================================
    // CHECKPOINT 10: BACK TO MEMBER WINDOW — INSTANT TOKEN REVOCATION
    // =========================================================================
    await memberPage.bringToFront();
    const tokenRow = memberPage.getByRole('row', { name: new RegExp(tokenName) });
    await tokenRow.getByRole('button', { name: 'Revoke' }).click();
    await expect(tokenRow.getByText('Revoked')).toBeVisible();

    const revokedResponse = await fetch(MCP_URL, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${agentToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });

    expect(revokedResponse.status).toBe(401);
    agentLogs.push({
      label: `TOKEN REVOKED · ${tokenName}`,
      status: 'denied',
      detail: `Gateway HTTP status after revocation: ${revokedResponse.status} Unauthorized`,
    });
    await showAgentOverlay(memberPage, agentLogs);
    await showDemoBanner(
      memberPage,
      'WINDOW 2 · MEMBER',
      'Step 10: Instant Token Revocation',
      'Revoked token is rejected immediately with 401 Unauthorized',
    );
    await memberPage.pause();
  } finally {
    await approverContext.close();
    await memberContext.close();
    await adminContext.close();
  }
});
