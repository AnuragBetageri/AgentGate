import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { AddressInfo } from 'node:net';
import { createServer } from 'node:http';
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { startTestPostgres } from '@agentgate/server-testing';
import { AccessPolicyService } from '@agentgate/server-access';
import {
  createDatabaseClient,
  runDatabaseMigrations,
  type DatabaseClient,
} from '@agentgate/server-db';
import { Argon2PasswordHasher, hashAgentToken } from '@agentgate/server-identity';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { resolve } from 'node:path';
import { AppModule } from './app.module';
import { configureApp } from './configure-app';

const agentToken = `ag_${'A'.repeat(43)}`;
const adminEmail = 'admin@agentgate.test';
const adminPassword = 'temporary-admin-password';
const approverEmail = 'approver@agentgate.test';
const approverPassword = 'temporary-approver-password';
const jwtSecret = 'integration-jwt-secret-with-at-least-thirty-two-bytes';
const credentialEncryptionKey = Buffer.alloc(32, 19).toString('base64');

describe('MCP gateway integration', () => {
  let container: StartedPostgreSqlContainer;
  let database: DatabaseClient;
  let app: INestApplication;
  let baseUrl: string;
  let apiUrl: string;
  let gatewayUserId: string;
  let gatewayTokenId: string;
  let adminUserId: string;
  let approverUserId: string;
  let upstreams: Array<{ readonly url: string; close(): Promise<void> }>;
  let previousEnvironment: Record<string, string | undefined>;

  beforeAll(async () => {
    container = await startTestPostgres();
    database = createDatabaseClient(container.getConnectionUri());
    await runDatabaseMigrations(database, resolve(process.cwd(), 'libs/server/db/src/migrations'));

    previousEnvironment = {
      AG_DATABASE_URL: process.env['AG_DATABASE_URL'],
      AG_JWT_SECRET: process.env['AG_JWT_SECRET'],
      AG_CREDENTIAL_ENCRYPTION_KEY: process.env['AG_CREDENTIAL_ENCRYPTION_KEY'],
    };
    process.env['AG_DATABASE_URL'] = container.getConnectionUri();
    process.env['AG_JWT_SECRET'] = jwtSecret;
    process.env['AG_CREDENTIAL_ENCRYPTION_KEY'] = credentialEncryptionKey;
    upstreams = [
      await startRegistryTestUpstream('primary', 'primary-secret'),
      await startRegistryTestUpstream('secondary', 'secondary-secret'),
    ];

    const adminHash = await new Argon2PasswordHasher().hash(adminPassword);
    const admin = await database.pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, console_role, must_change_password)
       VALUES ($1, $2, 'admin', false) RETURNING id`,
      [adminEmail, adminHash],
    );
    const seededAdmin = admin.rows[0];
    if (!seededAdmin) {
      throw new Error('Failed to seed the integration admin');
    }
    adminUserId = seededAdmin.id;

    const approverHash = await new Argon2PasswordHasher().hash(approverPassword);
    const approver = await database.pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, console_role, must_change_password)
       VALUES ($1, $2, 'approver', false) RETURNING id`,
      [approverEmail, approverHash],
    );
    const seededApprover = approver.rows[0];
    if (!seededApprover) {
      throw new Error('Failed to seed the integration approver');
    }
    approverUserId = seededApprover.id;
    await database.pool.query(
      `INSERT INTO user_roles (user_id, role_id, granted_by)
       SELECT $1, role.id, $2 FROM roles role WHERE role.key = 'LEAD_DEVELOPER'`,
      [approverUserId, adminUserId],
    );

    const gatewayUser = await database.pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, console_role, must_change_password)
       VALUES ('gateway@agentgate.test', 'unused-integration-hash', 'member', false)
       RETURNING id`,
    );
    const seededGatewayUser = gatewayUser.rows[0];
    if (!seededGatewayUser) {
      throw new Error('Failed to seed the integration gateway user');
    }
    gatewayUserId = seededGatewayUser.id;
    await database.pool.query(
      `INSERT INTO user_roles (user_id, role_id, granted_by)
       SELECT $1, role.id, $2 FROM roles role WHERE role.key = 'INTERN'`,
      [gatewayUserId, adminUserId],
    );
    await database.pool.query(
      `INSERT INTO role_permissions
         (role_id, tool_pattern, effect, argument_rules, approver_role_id, reason)
       SELECT requester_role.id, 'pgdemo__query', 'APPROVAL_REQUIRED',
              '[{"argument":"sql","operator":"SQL_STATEMENT_IN","value":["DELETE"]}]'::jsonb,
              approver_role.id, 'Database deletion requires review'
       FROM roles requester_role CROSS JOIN roles approver_role
       WHERE requester_role.key = 'INTERN' AND approver_role.key = 'LEAD_DEVELOPER'`,
    );
    await database.pool.query(
      `INSERT INTO role_permissions (role_id, tool_pattern, effect, argument_rules)
       SELECT role.id, permission.tool_pattern, permission.effect, permission.argument_rules::jsonb
       FROM roles role
       CROSS JOIN (VALUES
         ('pgdemo__list_tables', 'ALLOW', '[]'),
         ('pgdemo__query', 'ALLOW', '[{"argument":"sql","operator":"SQL_STATEMENT_IN","value":["SELECT"]}]'),
         ('second__list_tables', 'ALLOW', '[]'),
         ('second__query', 'ALLOW', '[{"argument":"sql","operator":"SQL_STATEMENT_IN","value":["SELECT"]}]'),
         ('pgstdio__list_tables', 'ALLOW', '[]'),
         ('pgstdio__query', 'ALLOW', '[{"argument":"sql","operator":"SQL_STATEMENT_IN","value":["SELECT"]}]')
       ) AS permission(tool_pattern, effect, argument_rules)
       WHERE role.key = 'INTERN'`,
    );
    const gatewayToken = await database.pool.query<{ id: string }>(
      `INSERT INTO agent_tokens (user_id, name, token_hash, expires_at)
       VALUES ($1, 'integration gateway', $2, now() + interval '1 hour')
       RETURNING id`,
      [gatewayUserId, hashAgentToken(agentToken)],
    );
    gatewayTokenId = gatewayToken.rows[0]?.id ?? '';
    if (!gatewayTokenId) {
      throw new Error('Failed to seed the integration agent token');
    }

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.listen(0);
    baseUrl = await app.getUrl();
    apiUrl = `${baseUrl}/api/v1`;
  }, 90_000);

  afterAll(async () => {
    await app?.close();
    for (const upstream of upstreams ?? []) {
      await upstream.close();
    }
    await database?.pool.end();
    await container?.stop();

    for (const [name, value] of Object.entries(previousEnvironment ?? {})) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });

  it('sets baseline HTTP security headers', async () => {
    const response = await fetch(`${baseUrl}/healthz`);

    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(response.headers.get('referrer-policy')).toBeTruthy();
    expect(response.headers.get('content-security-policy')).toBeTruthy();
    expect(response.headers.get('x-powered-by')).toBeNull();
  });

  it('registers and discovers two servers, then exposes only enabled, permitted tools', async () => {
    const loginResponse = await fetch(`${apiUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: adminEmail, password: adminPassword }),
    });
    expect(loginResponse.status).toBe(200);
    const login = (await loginResponse.json()) as { accessToken: string };
    const adminAuthorization = { authorization: `Bearer ${login.accessToken}` };

    const insecureProductionRegistration = await fetch(`${apiUrl}/servers`, {
      method: 'POST',
      headers: { ...adminAuthorization, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'insecure production server',
        prefix: 'insecure',
        environment: 'production',
        configuration: { transport: 'http', url: 'http://example.test/mcp' },
      }),
    });
    expect(insecureProductionRegistration.status).toBe(400);

    const registered: Array<{ id: string; prefix: string }> = [];
    for (const [index, upstream] of upstreams.entries()) {
      const prefix = index === 0 ? 'pgdemo' : 'second';
      const registerResponse = await fetch(`${apiUrl}/servers`, {
        method: 'POST',
        headers: { ...adminAuthorization, 'content-type': 'application/json' },
        body: JSON.stringify({
          name: `${prefix} integration upstream`,
          prefix,
          environment: index === 0 ? 'development' : 'staging',
          configuration: { transport: 'http', url: upstream.url },
          credentials: {
            authorization: `Bearer ${index === 0 ? 'primary-secret' : 'secondary-secret'}`,
          },
        }),
      });
      expect(registerResponse.status).toBe(201);
      const server = (await registerResponse.json()) as { id: string; prefix: string };
      registered.push(server);

      const replaceCredentials = await fetch(`${apiUrl}/servers/${server.id}/credentials`, {
        method: 'PUT',
        headers: { ...adminAuthorization, 'content-type': 'application/json' },
        body: JSON.stringify({
          credentials: {
            authorization: `Bearer ${index === 0 ? 'primary-secret' : 'secondary-secret'}`,
          },
        }),
      });
      expect(replaceCredentials.status).toBe(200);

      const encryptedCredential = await database.pool.query<{ ciphertext: Buffer }>(
        'SELECT ciphertext FROM mcp_server_credentials WHERE server_id = $1',
        [server.id],
      );
      expect(encryptedCredential.rows[0]?.ciphertext.toString('utf8')).not.toContain('secret');

      const discoveryResponse = await fetch(`${apiUrl}/servers/${server.id}/discover`, {
        method: 'POST',
        headers: adminAuthorization,
      });
      expect(discoveryResponse.status).toBe(201);
      const discovered = (await discoveryResponse.json()) as Array<{
        name: string;
        enabled: boolean;
        riskLevel: string | null;
      }>;
      expect(discovered.map((tool) => tool.name).sort()).toEqual(['list_tables', 'query']);
      expect(discovered.every((tool) => !tool.enabled && tool.riskLevel === null)).toBe(true);

      for (const tool of discovered) {
        const enableResponse = await fetch(
          `${apiUrl}/servers/${server.id}/tools/${encodeURIComponent(tool.name)}`,
          {
            method: 'PATCH',
            headers: { ...adminAuthorization, 'content-type': 'application/json' },
            body: JSON.stringify({ enabled: true, riskLevel: 'LOW' }),
          },
        );
        expect(enableResponse.status).toBe(200);
      }
    }

    const stdioRegistration = await fetch(`${apiUrl}/servers`, {
      method: 'POST',
      headers: { ...adminAuthorization, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'PostgreSQL stdio integration upstream',
        prefix: 'pgstdio',
        environment: 'development',
        configuration: {
          transport: 'stdio',
          command: process.execPath,
          args: ['--import', 'tsx', 'apps/demo-mcp-postgres/src/main.ts'],
        },
        credentials: { AG_DEMO_DATABASE_URL: container.getConnectionUri() },
      }),
    });
    expect(stdioRegistration.status).toBe(201);
    const stdioServer = (await stdioRegistration.json()) as { id: string; prefix: string };
    registered.push(stdioServer);
    const stdioDiscovery = await fetch(`${apiUrl}/servers/${stdioServer.id}/discover`, {
      method: 'POST',
      headers: adminAuthorization,
    });
    expect(stdioDiscovery.status).toBe(201);
    const stdioTools = (await stdioDiscovery.json()) as Array<{
      name: string;
      enabled: boolean;
      riskLevel: string | null;
    }>;
    expect(stdioTools.map((tool) => tool.name).sort()).toEqual(['list_tables', 'query']);
    expect(stdioTools.every((tool) => !tool.enabled && tool.riskLevel === null)).toBe(true);
    for (const tool of stdioTools) {
      const enableResponse = await fetch(
        `${apiUrl}/servers/${stdioServer.id}/tools/${encodeURIComponent(tool.name)}`,
        {
          method: 'PATCH',
          headers: { ...adminAuthorization, 'content-type': 'application/json' },
          body: JSON.stringify({ enabled: true, riskLevel: 'MEDIUM' }),
        },
      );
      expect(enableResponse.status).toBe(200);
    }

    const listedServers = await fetch(`${apiUrl}/servers`, { headers: adminAuthorization });
    expect(listedServers.status).toBe(200);
    const serverListJson = await listedServers.text();
    expect(serverListJson).not.toContain('primary-secret');
    expect(serverListJson).not.toContain(container.getConnectionUri());

    const client = new Client({ name: 'agentgate-integration', version: '0.1.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${agentToken}` } },
    });

    try {
      await client.connect(transport);
      const { tools } = await client.listTools();

      expect(tools.map((tool) => tool.name)).toEqual([
        'pgdemo__list_tables',
        'pgdemo__query',
        'pgstdio__list_tables',
        'pgstdio__query',
        'second__list_tables',
        'second__query',
      ]);

      const result = await client.callTool({
        name: 'pgdemo__query',
        arguments: { sql: 'SELECT 1 AS one' },
      });

      expect(result.content).toEqual([
        { type: 'text', text: '[{"source":"primary","sql":"SELECT 1 AS one"}]' },
      ]);
      expect(result.isError).not.toBe(true);
      const secondResult = await client.callTool({
        name: 'second__query',
        arguments: { sql: 'SELECT 1 AS one' },
      });
      expect(secondResult.content).toEqual([
        { type: 'text', text: '[{"source":"secondary","sql":"SELECT 1 AS one"}]' },
      ]);
      const stdioResult = await client.callTool({
        name: 'pgstdio__query',
        arguments: { sql: 'SELECT 1 AS one' },
      });
      expect(stdioResult.content).toEqual([{ type: 'text', text: '[{"one":1}]' }]);

      const audit = await database.pool.query(
        `SELECT agent_id, token_id, server_prefix, tool_name, decision, outcome,
                reason, latency_ms
         FROM audit_events
         WHERE tool_name = $1`,
        ['pgdemo__query'],
      );
      expect(audit.rows).toMatchObject([
        {
          agent_id: gatewayUserId,
          token_id: gatewayTokenId,
          server_prefix: 'pgdemo',
          tool_name: 'pgdemo__query',
          decision: 'allow',
          outcome: 'success',
          reason: 'Tool call succeeded',
          latency_ms: expect.any(Number),
        },
      ]);

      const denied = await client.callTool({
        name: 'pgstdio__query',
        arguments: { sql: 'DELETE FROM users' },
      });
      expect(denied.isError).toBe(true);
      expect(denied.content).toContainEqual(
        expect.objectContaining({
          text: expect.stringContaining('Denied by AgentGate: No permission allows pgstdio__query'),
        }),
      );
      const denialAudit = await database.pool.query(
        `SELECT decision, outcome FROM audit_events WHERE tool_name = $1 AND decision = 'deny'`,
        ['pgstdio__query'],
      );
      expect(denialAudit.rows).toEqual([{ decision: 'deny', outcome: 'failure' }]);

      const approverLogin = await fetch(`${apiUrl}/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: approverEmail, password: approverPassword }),
      });
      expect(approverLogin.status).toBe(200);
      const approverSession = (await approverLogin.json()) as { accessToken: string };
      const approverAuthorization = { authorization: `Bearer ${approverSession.accessToken}` };

      const pendingCall = await client.callTool({
        name: 'pgdemo__query',
        arguments: { sql: 'DELETE FROM users' },
      });
      expect(pendingCall.isError).toBe(true);
      const pendingMessage = String(
        pendingCall.content[0]?.type === 'text' ? pendingCall.content[0].text : '',
      );
      const requestNumber = /Approval request #(\d+) is pending/.exec(pendingMessage)?.[1];
      expect(requestNumber).toBeDefined();
      expect(pendingMessage).toContain('LEAD_DEVELOPER');

      const inboxResponse = await fetch(`${apiUrl}/approvals`, {
        headers: approverAuthorization,
      });
      expect(inboxResponse.status).toBe(200);
      expect(await inboxResponse.json()).toEqual([
        expect.objectContaining({
          requestNumber,
          requesterEmail: 'gateway@agentgate.test',
          toolName: 'pgdemo__query',
          approverRole: 'LEAD_DEVELOPER',
        }),
      ]);

      const unqualifiedDecision = await fetch(`${apiUrl}/approvals/${requestNumber}/decision`, {
        method: 'POST',
        headers: { ...approverAuthorization, 'content-type': 'application/json' },
        body: JSON.stringify({ decision: 'APPROVE', comment: 'Reviewed for the demo' }),
      });
      expect(unqualifiedDecision.status).toBe(200);
      expect(await unqualifiedDecision.json()).toMatchObject({
        requestNumber,
        status: 'APPROVED',
        decidedBy: approverUserId,
        decisionComment: 'Reviewed for the demo',
      });

      const retriedCall = await client.callTool({
        name: 'pgdemo__query',
        arguments: { sql: 'DELETE FROM users' },
      });
      expect(retriedCall.isError).not.toBe(true);
      expect(retriedCall.content).toEqual([
        { type: 'text', text: '[{"source":"primary","sql":"DELETE FROM users"}]' },
      ]);

      const repeatedCall = await client.callTool({
        name: 'pgdemo__query',
        arguments: { sql: 'DELETE FROM users' },
      });
      expect(repeatedCall.isError).toBe(true);
      expect(repeatedCall.content).toContainEqual(
        expect.objectContaining({ text: expect.stringContaining('has already been used') }),
      );
      const approvalAudit = await database.pool.query(
        `SELECT decision, outcome FROM audit_events
         WHERE tool_name = 'pgdemo__query' AND decision = 'approval_required'
         ORDER BY outcome`,
      );
      expect(approvalAudit.rows).toEqual([
        { decision: 'approval_required', outcome: 'failure' },
        { decision: 'approval_required', outcome: 'pending' },
      ]);
      const approvedCallAudit = await database.pool.query(
        `SELECT count(*)::int AS count FROM audit_events
         WHERE tool_name = 'pgdemo__query' AND decision = 'allow' AND outcome = 'success'`,
      );
      expect(approvedCallAudit.rows[0]?.count).toBe(2);

      const searchUrl = new URL(`${apiUrl}/audit`);
      searchUrl.searchParams.set('userId', gatewayUserId);
      searchUrl.searchParams.set('toolName', 'pgdemo__query');
      searchUrl.searchParams.set('from', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
      searchUrl.searchParams.set('to', new Date(Date.now() + 60_000).toISOString());
      searchUrl.searchParams.set('limit', '2');
      const auditFirstPageResponse = await fetch(searchUrl, { headers: adminAuthorization });
      expect(auditFirstPageResponse.status).toBe(200);
      const auditFirstPage = (await auditFirstPageResponse.json()) as {
        items: Array<{ id: string; tokenId: string; reason: string; latencyMs: number }>;
        nextCursor: string | null;
      };
      expect(auditFirstPage.items).toHaveLength(2);
      expect(auditFirstPage.items[0]).toMatchObject({
        tokenId: gatewayTokenId,
        reason: expect.any(String),
        latencyMs: expect.any(Number),
      });
      expect(auditFirstPage.nextCursor).toBeTruthy();

      const auditNextPageUrl = new URL(searchUrl);
      if (!auditFirstPage.nextCursor) {
        throw new Error('Expected the first audit page to include a cursor');
      }
      auditNextPageUrl.searchParams.set('cursor', auditFirstPage.nextCursor);
      const auditSecondPageResponse = await fetch(auditNextPageUrl, {
        headers: adminAuthorization,
      });
      expect(auditSecondPageResponse.status).toBe(200);
      const auditSecondPage = (await auditSecondPageResponse.json()) as {
        items: Array<{ id: string }>;
        nextCursor: string | null;
      };
      expect(auditSecondPage.items).toHaveLength(2);
      expect(auditSecondPage.items.map((item) => item.id)).not.toContain(
        auditFirstPage.items[0]?.id,
      );
      expect(auditSecondPage.nextCursor).toBeNull();

      const dashboardResponse = await fetch(`${apiUrl}/dashboard`, {
        headers: adminAuthorization,
      });
      expect(dashboardResponse.status).toBe(200);
      expect(await dashboardResponse.json()).toMatchObject({
        callsToday: expect.any(Number),
        denialsToday: expect.any(Number),
        pendingApprovals: 0,
        activeUsers: 3,
        topTools: expect.arrayContaining([
          expect.objectContaining({ toolName: 'pgdemo__query', calls: expect.any(Number) }),
        ]),
        recentActivity: expect.arrayContaining([
          expect.objectContaining({
            tokenId: gatewayTokenId,
            reason: expect.any(String),
            latencyMs: expect.any(Number),
          }),
        ]),
      });

      const disableTool = await fetch(`${apiUrl}/servers/${registered[1]?.id}/tools/query`, {
        method: 'PATCH',
        headers: { ...adminAuthorization, 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: false, riskLevel: 'LOW' }),
      });
      expect(disableTool.status).toBe(200);
      const updatedTools = await client.listTools();
      expect(updatedTools.tools.map((tool) => tool.name)).toEqual([
        'pgdemo__list_tables',
        'pgdemo__query',
        'pgstdio__list_tables',
        'pgstdio__query',
        'second__list_tables',
      ]);
    } finally {
      await client.close();
    }
  }, 90_000);

  it('forces temporary-password changes and supports personal token lifecycle actions', async () => {
    const invalidLogin = await fetch(`${apiUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: adminEmail, password: 'wrong-password' }),
    });
    expect(invalidLogin.status).toBe(401);

    const adminLogin = await fetch(`${apiUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: adminEmail, password: adminPassword }),
    });
    const adminLoginBody = await adminLogin.json();
    expect(adminLogin.status, JSON.stringify(adminLoginBody)).toBe(200);
    const adminSession = adminLoginBody as { accessToken: string };
    const adminAuthorization = { authorization: `Bearer ${adminSession.accessToken}` };

    const temporaryPassword = 'member-temporary-password';
    const createUser = await fetch(`${apiUrl}/users`, {
      method: 'POST',
      headers: { ...adminAuthorization, 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'member@agentgate.test',
        temporaryPassword,
        consoleRole: 'member',
      }),
    });
    expect(createUser.status).toBe(201);
    const createdUser = (await createUser.json()) as { id: string; mustChangePassword: boolean };
    expect(createdUser.mustChangePassword).toBe(true);

    const rolesResponse = await fetch(`${apiUrl}/access/roles`, {
      headers: adminAuthorization,
    });
    const roles = (await rolesResponse.json()) as Array<{
      key: string;
      parentRole: string | null;
    }>;
    expect(rolesResponse.status).toBe(200);
    expect(roles).toHaveLength(6);
    expect(roles.find((role) => role.key === 'LEAD_DEVELOPER')?.parentRole).toBe('DEVELOPER');

    const grantRole = await fetch(`${apiUrl}/access/users/${createdUser.id}/roles/DEVELOPER`, {
      method: 'PUT',
      headers: { ...adminAuthorization, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(grantRole.status).toBe(200);
    expect(await grantRole.json()).toMatchObject({
      userId: createdUser.id,
      role: 'DEVELOPER',
      expiresAt: null,
    });
    const userRolesResponse = await fetch(`${apiUrl}/access/users/${createdUser.id}/roles`, {
      headers: adminAuthorization,
    });
    expect(userRolesResponse.status).toBe(200);
    expect(await userRolesResponse.json()).toEqual([{ role: 'DEVELOPER', expiresAt: null }]);

    const createPermission = await fetch(`${apiUrl}/access/permissions`, {
      method: 'POST',
      headers: { ...adminAuthorization, 'content-type': 'application/json' },
      body: JSON.stringify({
        role: 'INTERN',
        toolPattern: 'pgdemo__query',
        effect: 'ALLOW',
        rules: [
          {
            argument: 'sql',
            operator: 'SQL_STATEMENT_IN',
            value: ['SELECT'],
          },
        ],
      }),
    });
    expect(createPermission.status).toBe(201);
    const permission = (await createPermission.json()) as { id: string };
    const listedPermissions = await fetch(`${apiUrl}/access/permissions`, {
      headers: adminAuthorization,
    });
    expect(listedPermissions.status).toBe(200);
    expect(
      ((await listedPermissions.json()) as Array<{ id: string }>).some(
        (item) => item.id === permission.id,
      ),
    ).toBe(true);

    const deletePermission = await fetch(`${apiUrl}/access/permissions/${permission.id}`, {
      method: 'DELETE',
      headers: adminAuthorization,
    });
    expect(deletePermission.status).toBe(204);

    const memberLogin = await fetch(`${apiUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'member@agentgate.test', password: temporaryPassword }),
    });
    expect(memberLogin.status).toBe(200);
    const memberSession = (await memberLogin.json()) as {
      accessToken: string;
      mustChangePassword: boolean;
    };
    expect(memberSession.mustChangePassword).toBe(true);
    const memberAuthorization = { authorization: `Bearer ${memberSession.accessToken}` };
    const memberRegistryAccess = await fetch(`${apiUrl}/servers`, {
      headers: memberAuthorization,
    });
    expect(memberRegistryAccess.status).toBe(403);
    const expiry = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    const blockedTokenCreate = await fetch(`${apiUrl}/agent-tokens`, {
      method: 'POST',
      headers: { ...memberAuthorization, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'blocked', expiresAt: expiry }),
    });
    expect(blockedTokenCreate.status).toBe(403);

    const changePassword = await fetch(`${apiUrl}/auth/change-password`, {
      method: 'POST',
      headers: { ...memberAuthorization, 'content-type': 'application/json' },
      body: JSON.stringify({
        currentPassword: temporaryPassword,
        newPassword: 'member-new-secure-password',
      }),
    });
    expect(changePassword.status).toBe(204);

    const currentAccess = await fetch(`${apiUrl}/access/me`, {
      headers: memberAuthorization,
    });
    expect(currentAccess.status).toBe(200);
    expect(await currentAccess.json()).toMatchObject({
      roles: expect.arrayContaining([expect.objectContaining({ key: 'DEVELOPER', depth: 0 })]),
    });
    const revokeRole = await fetch(`${apiUrl}/access/users/${createdUser.id}/roles/DEVELOPER`, {
      method: 'DELETE',
      headers: adminAuthorization,
    });
    expect(revokeRole.status).toBe(204);

    const memberUserList = await fetch(`${apiUrl}/users`, {
      headers: memberAuthorization,
    });
    expect(memberUserList.status).toBe(403);

    const createdTokenResponse = await fetch(`${apiUrl}/agent-tokens`, {
      method: 'POST',
      headers: { ...memberAuthorization, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'personal token', expiresAt: expiry }),
    });
    expect(createdTokenResponse.status).toBe(201);
    const createdToken = (await createdTokenResponse.json()) as {
      token: string;
      record: { id: string };
    };
    expect(createdToken.token).toMatch(/^ag_[A-Za-z0-9_-]{43}$/);

    const listedTokens = await fetch(`${apiUrl}/agent-tokens`, {
      headers: memberAuthorization,
    });
    const listedTokenRecords = (await listedTokens.json()) as Array<Record<string, unknown>>;
    expect(listedTokens.status).toBe(200);
    expect(listedTokenRecords).toHaveLength(1);
    expect(JSON.stringify(listedTokenRecords)).not.toContain(createdToken.token);
    expect(JSON.stringify(listedTokenRecords)).not.toContain('token_hash');

    const revokeToken = await fetch(`${apiUrl}/agent-tokens/${createdToken.record.id}`, {
      method: 'DELETE',
      headers: memberAuthorization,
    });
    expect(revokeToken.status).toBe(204);
    const afterRevoke = await fetch(`${apiUrl}/agent-tokens`, {
      headers: memberAuthorization,
    });
    expect((await afterRevoke.json())[0].revokedAt).toBeTruthy();

    const memberAgain = await fetch(`${apiUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'member@agentgate.test',
        password: 'member-new-secure-password',
      }),
    });
    expect(memberAgain.status).toBe(200);

    const logout = await fetch(`${apiUrl}/auth/logout`, {
      method: 'POST',
      headers: memberAuthorization,
    });
    expect(logout.status).toBe(204);
    const currentUserAfterLogout = await fetch(`${apiUrl}/auth/me`, {
      headers: memberAuthorization,
    });
    expect(currentUserAfterLogout.status).toBe(401);

    const adminStillActive = await database.pool.query<{ is_active: boolean }>(
      'SELECT is_active FROM users WHERE id = $1',
      [adminUserId],
    );
    expect(adminStillActive.rows[0]?.is_active).toBe(true);
  });

  it('rejects expired, revoked and inactive-user agent tokens at the gateway', async () => {
    const expiredToken = `ag_${'C'.repeat(43)}`;
    const revokedToken = `ag_${'D'.repeat(43)}`;
    const inactiveToken = `ag_${'E'.repeat(43)}`;

    await database.pool.query(
      `INSERT INTO agent_tokens (user_id, name, token_hash, expires_at)
       VALUES
         ($1, 'expired', $2, now() - interval '1 second'),
         ($1, 'revoked', $3, now() + interval '1 hour')`,
      [gatewayUserId, hashAgentToken(expiredToken), hashAgentToken(revokedToken)],
    );
    await database.pool.query(`UPDATE agent_tokens SET revoked_at = now() WHERE token_hash = $1`, [
      hashAgentToken(revokedToken),
    ]);
    const inactiveUser = await database.pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, console_role, is_active, must_change_password)
       VALUES ('inactive@agentgate.test', 'unused-integration-hash', 'member', false, false)
       RETURNING id`,
    );
    const seededInactiveUser = inactiveUser.rows[0];
    if (!seededInactiveUser) {
      throw new Error('Failed to seed the inactive integration user');
    }
    await database.pool.query(
      `INSERT INTO agent_tokens (user_id, name, token_hash, expires_at)
       VALUES ($1, 'inactive user', $2, now() + interval '1 hour')`,
      [seededInactiveUser.id, hashAgentToken(inactiveToken)],
    );

    for (const token of [expiredToken, revokedToken, inactiveToken]) {
      const response = await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      });
      expect(response.status).toBe(401);
    }
  });

  it('applies approved temporary roles only to owned connectors and stops applying them after expiry', async () => {
    const memberEmail = 'temporary-access@example.test';
    const memberPassword = 'integration-only-password';
    const {
      rows: [member],
    } = await database.pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, console_role, must_change_password)
       VALUES ($1, $2, 'member', false) RETURNING id`,
      [memberEmail, await new Argon2PasswordHasher().hash(memberPassword)],
    );
    if (!member) throw new Error('Temporary-access test member was not created');

    async function login(email: string, password: string) {
      const result = await fetch(`${apiUrl}/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      expect(result.status).toBe(200);
      const session = (await result.json()) as { accessToken: string };
      return { authorization: `Bearer ${session.accessToken}`, 'content-type': 'application/json' };
    }
    const admin = await login(adminEmail, adminPassword);
    const approver = await login(approverEmail, approverPassword);
    const requester = await login(memberEmail, memberPassword);
    async function write(path: string, headers: typeof admin, body: object, method = 'POST') {
      return fetch(`${apiUrl}${path}`, { method, headers, body: JSON.stringify(body) });
    }

    const teamResponse = await write('/access/teams', admin, { name: 'Temporary-access test' });
    expect(teamResponse.status).toBe(201);
    const { id: teamId } = (await teamResponse.json()) as { id: string };
    const teamMembers = `/access/teams/${teamId}/members`;
    expect(
      (await write(`${teamMembers}/${member.id}`, admin, { canApprove: true }, 'PUT')).status,
    ).toBe(204);

    const {
      rows: [owned],
    } = await database.pool.query<{ id: string }>(
      `INSERT INTO mcp_servers (name, prefix, environment, transport, configuration)
       VALUES ('Owned integration connector', 'owned', 'development', 'http', '{"transport":"http","url":"http://example.test"}')
       RETURNING id`,
    );
    if (!owned) throw new Error('Owned connector was not created');
    expect(
      (await write(`/access/teams/servers/${owned.id}`, admin, { teamId }, 'PUT')).status,
    ).toBe(204);
    const rule = {
      operator: 'ANY',
      rules: [{ argument: 'mode', operator: 'ARG_IN', value: ['preview', 'summary'] }],
    };
    expect(
      (
        await write('/access/permissions', admin, {
          role: 'DEVELOPER',
          toolPattern: '*__temporary_test',
          effect: 'ALLOW',
          rules: [rule],
        })
      ).status,
    ).toBe(201);

    const input = { role: 'DEVELOPER', teamId, minutes: 15, reason: 'Integration test' };
    expect(
      (await write('/access/temporary', requester, { ...input, role: 'SECURITY_ADMIN' })).status,
    ).toBe(400);
    const requested = await write('/access/temporary', requester, input);
    expect(requested.status).toBe(201);
    const { id } = (await requested.json()) as { id: string };
    const decisionPath = `/access/temporary/${id}/decision`;
    expect((await write(decisionPath, requester, { decision: 'APPROVE' })).status).toBe(404);
    expect((await write(decisionPath, approver, { decision: 'APPROVE' })).status).toBe(404);
    expect(
      (await write(`${teamMembers}/${approverUserId}`, admin, { canApprove: true }, 'PUT')).status,
    ).toBe(204);
    const inbox = await fetch(`${apiUrl}/access/temporary`, { headers: approver });
    expect(await inbox.json()).toMatchObject({ requests: [{ id, canDecide: true }] });
    expect((await write(decisionPath, approver, { decision: 'APPROVE' })).status).toBe(204);
    expect((await write(decisionPath, approver, { decision: 'APPROVE' })).status).toBe(404);

    const access = app.get(AccessPolicyService);
    const args = { mode: 'preview' };
    await expect(access.evaluate(member.id, 'owned__temporary_test', args)).resolves.toMatchObject({
      effect: 'ALLOW',
    });
    await expect(access.evaluate(member.id, 'owned__temporary_test', {})).resolves.toMatchObject({
      effect: 'DENY',
    });
    await expect(access.evaluate(member.id, 'second__temporary_test', args)).resolves.toMatchObject(
      { effect: 'DENY' },
    );

    await database.pool.query(
      `UPDATE temporary_access_requests SET expires_at = now() - interval '1 second' WHERE id = $1`,
      [id],
    );
    await expect(access.evaluate(member.id, 'owned__temporary_test', args)).resolves.toMatchObject({
      effect: 'DENY',
    });

    const globalRequest = await write('/access/temporary', requester, { ...input, teamId: null });
    expect(globalRequest.status).toBe(201);
    const global = (await globalRequest.json()) as { id: string };
    const globalPath = `/access/temporary/${global.id}/decision`;
    expect((await write(globalPath, approver, { decision: 'APPROVE' })).status).toBe(404);
    expect((await write(globalPath, admin, { decision: 'APPROVE' })).status).toBe(204);
    await expect(access.evaluate(member.id, 'second__temporary_test', args)).resolves.toMatchObject(
      { effect: 'ALLOW' },
    );
  });

  it('blocks outbound secrets and masks returned data on the MCP path', async () => {
    const client = new Client({ name: 'dlp-test', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${agentToken}` } },
      }),
    );
    try {
      const denied = await client.callTool({
        name: 'pgdemo__query',
        arguments: { sql: `SELECT 'ghp_${'x'.repeat(36)}'` },
      });
      expect(denied.isError).toBe(true);
      expect(JSON.stringify(denied)).toContain('DLP blocked');

      const result = await client.callTool({
        name: 'pgdemo__query',
        arguments: { sql: "SELECT 'example@example.test'" },
      });
      expect(result.isError).toBeFalsy();
      expect(JSON.stringify(result)).toContain('[REDACTED EMAIL]');
      expect(JSON.stringify(result)).not.toContain('example@example.test');
    } finally {
      await client.close();
    }
  });

  it('notifies connected clients when their visible tools change', async () => {
    const client = new Client({ name: 'list-changed-test', version: '1.0.0' });
    let notifications = 0;
    client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
      notifications += 1;
    });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${agentToken}` } },
      }),
    );
    const denyRule = `INSERT INTO role_permissions (role_id, tool_pattern, effect, reason)
       SELECT id, 'pgdemo__list_tables', 'DENY', 'list-changed test' FROM roles WHERE key = 'INTERN'`;
    try {
      expect((await client.listTools()).tools.map((tool) => tool.name)).toContain(
        'pgdemo__list_tables',
      );

      await database.pool.query(denyRule);
      await waitForNotification(() => notifications > 0);
      expect((await client.listTools()).tools.map((tool) => tool.name)).not.toContain(
        'pgdemo__list_tables',
      );

      const before = notifications;
      await database.pool.query("DELETE FROM role_permissions WHERE reason = 'list-changed test'");
      await waitForNotification(() => notifications > before);
      expect((await client.listTools()).tools.map((tool) => tool.name)).toContain(
        'pgdemo__list_tables',
      );
    } finally {
      await database.pool.query("DELETE FROM role_permissions WHERE reason = 'list-changed test'");
      await client.close();
    }

    async function waitForNotification(received: () => boolean): Promise<void> {
      // Re-announce until the client's event stream is open; undelivered notices are resent.
      for (let attempt = 0; attempt < 40 && !received(); attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        if (attempt % 4 === 3) {
          await database.pool.query("SELECT pg_notify('gateway_tools_changed', 'test')");
        }
      }
      expect(received()).toBe(true);
    }
  });

  it('binds MCP sessions to their token and closes them when the token is revoked', async () => {
    const sessionToken = `ag_${'F'.repeat(43)}`;
    await database.pool.query(
      `INSERT INTO agent_tokens (user_id, name, token_hash, expires_at)
       VALUES ($1, 'session binding', $2, now() + interval '1 hour')`,
      [gatewayUserId, hashAgentToken(sessionToken)],
    );
    const headers = (token: string, sessionId?: string) => ({
      authorization: `Bearer ${token}`,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      'mcp-protocol-version': '2025-06-18',
      ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
    });
    const initialized = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: headers(sessionToken),
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'raw-session-test', version: '1.0.0' },
        },
      }),
    });
    expect(initialized.status).toBe(200);
    await initialized.text();
    const sessionId = initialized.headers.get('mcp-session-id') ?? '';
    expect(sessionId).not.toBe('');
    const notified = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: headers(sessionToken, sessionId),
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
    expect(notified.status).toBe(202);

    const hijack = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: headers(agentToken, sessionId),
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    });
    expect(hijack.status).toBe(404);
    expect((await fetch(`${baseUrl}/mcp`, { headers: headers(agentToken) })).status).toBe(400);

    const stream = await fetch(`${baseUrl}/mcp`, { headers: headers(sessionToken, sessionId) });
    expect(stream.status).toBe(200);
    expect(stream.headers.get('content-type')).toContain('text/event-stream');
    const reader = stream.body?.getReader();
    if (!reader) throw new Error('The MCP event stream has no body');

    await database.pool.query('UPDATE agent_tokens SET revoked_at = now() WHERE token_hash = $1', [
      hashAgentToken(sessionToken),
    ]);
    const ended = (async () => {
      while (!(await reader.read()).done) {
        // Drain keep-alive frames until the gateway closes the stream.
      }
      return true;
    })();
    await expect(
      Promise.race([ended, new Promise((resolve) => setTimeout(() => resolve(false), 10_000))]),
    ).resolves.toBe(true);
  });

  it('rejects MCP requests over the shared per-user limit with HTTP 429', async () => {
    await database.pool.query(
      `INSERT INTO gateway_rate_counters (scope, window_start, hits)
       VALUES ($1, date_trunc('minute', now()) + interval '1 minute', 120)
       ON CONFLICT (scope) DO UPDATE SET window_start = excluded.window_start, hits = excluded.hits`,
      [`user:${gatewayUserId}`],
    );
    const response = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${agentToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('60');
  });
});

async function startRegistryTestUpstream(
  source: string,
  expectedAuthorization: string,
): Promise<{ readonly url: string; close(): Promise<void> }> {
  const httpServer = createServer((request, response) => {
    if (request.method !== 'POST' || request.url !== '/mcp') {
      response.writeHead(404).end();
      return;
    }
    if (request.headers.authorization !== `Bearer ${expectedAuthorization}`) {
      response.writeHead(401).end();
      return;
    }

    const mcpServer = new McpServer({ name: `registry-test-${source}`, version: '0.1.0' });
    mcpServer.registerTool('list_tables', { title: 'List tables' }, async () => ({
      content: [{ type: 'text', text: `${source}-tables` }],
    }));
    mcpServer.registerTool(
      'query',
      { title: 'Query', inputSchema: { sql: z.string() } },
      async ({ sql }) => ({
        content: [{ type: 'text', text: JSON.stringify([{ source, sql }]) }],
      }),
    );
    const transport = new StreamableHTTPServerTransport();
    response.on('close', () => {
      mcpServer
        .close()
        .catch((error: unknown) => console.error('Test MCP server close failed', error));
    });
    void (async () => {
      try {
        await mcpServer.connect(transport);
        await transport.handleRequest(request, response);
      } catch (error) {
        console.error('Test MCP request failed', error);
        if (!response.headersSent) {
          response.writeHead(500).end();
        }
      }
    })();
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(0, '127.0.0.1', resolve);
  });
  const address = httpServer.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    close: async () => {
      httpServer.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        httpServer.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}
